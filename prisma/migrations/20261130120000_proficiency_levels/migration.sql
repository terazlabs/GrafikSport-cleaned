
-- CreateTable
CREATE TABLE "proficiency_level" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "name_pl" TEXT NOT NULL,
    "name_en" TEXT,
    "name_uk" TEXT,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proficiency_level_pkey" PRIMARY KEY ("id"),
    -- The app trims names and stores a missing translation as NULL
    -- (src/lib/content/localized-text.ts); these keep blank names out anyway.
    CONSTRAINT "proficiency_level_name_pl_not_blank" CHECK (btrim("name_pl") <> ''),
    CONSTRAINT "proficiency_level_name_en_not_blank" CHECK ("name_en" IS NULL OR btrim("name_en") <> ''),
    CONSTRAINT "proficiency_level_name_uk_not_blank" CHECK ("name_uk" IS NULL OR btrim("name_uk") <> '')
);

-- CreateIndex
CREATE INDEX "proficiency_level_facility_id_position_idx" ON "proficiency_level"("facility_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "proficiency_level_facility_id_id_key" ON "proficiency_level"("facility_id", "id");

-- AddForeignKey
ALTER TABLE "proficiency_level" ADD CONSTRAINT "proficiency_level_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Default levels --------------------------------------------------------------

-- Adds the three default levels to one facility.
CREATE FUNCTION insert_default_proficiency_levels(target_facility_id uuid) RETURNS void
  LANGUAGE sql VOLATILE
  AS $$
    INSERT INTO "proficiency_level" ("id", "facility_id", "name_pl", "name_en", "name_uk", "position")
    VALUES
      (gen_random_uuid(), target_facility_id, 'Poziom podstawowy', 'Entry level', 'Початковий рівень', 1),
      (gen_random_uuid(), target_facility_id, 'Poziom średni', 'Medium level', 'Середній рівень', 2),
      (gen_random_uuid(), target_facility_id, 'Poziom zaawansowany', 'Advanced', 'Просунутий рівень', 3);
  $$;

CREATE FUNCTION add_default_proficiency_levels() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    PERFORM insert_default_proficiency_levels(NEW."id");
    RETURN NULL;
  END
  $$;

REVOKE ALL ON FUNCTION insert_default_proficiency_levels(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION add_default_proficiency_levels() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insert_default_proficiency_levels(uuid) TO grafiksport_app;

CREATE TRIGGER facility_default_proficiency_levels
  AFTER INSERT ON "facility"
  FOR EACH ROW EXECUTE FUNCTION add_default_proficiency_levels();

-- Existing facilities get the defaults too. Row-level security on "facility"
-- is forced, so a migration role that is the tables' owner but doesn't bypass
-- row-level security would see no facilities. Not forcing it for this one
-- statement lets the owner see them all; the DO block is atomic, and other
-- sessions wait for this transaction, so nothing else runs without it.
DO $$
BEGIN
  ALTER TABLE "facility" NO FORCE ROW LEVEL SECURITY;
  PERFORM insert_default_proficiency_levels("id") FROM "facility";
  ALTER TABLE "facility" FORCE ROW LEVEL SECURITY;
END
$$;

-- Row-level security ----------------------------------------------------------

-- proficiency_level: facility-owned.
ALTER TABLE "proficiency_level" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "proficiency_level" FORCE ROW LEVEL SECURITY;
CREATE POLICY proficiency_level_current_facility ON "proficiency_level"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "proficiency_level" TO grafiksport_app;
