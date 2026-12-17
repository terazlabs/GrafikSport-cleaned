
-- CreateTable
CREATE TABLE "space" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "name" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "space_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "space_facility_id_id_key" ON "space"("facility_id", "id");

-- AddForeignKey
ALTER TABLE "space" ADD CONSTRAINT "space_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules Prisma's schema can't express -----------------------------------------

-- A name is stored trimmed, never empty, and at most 60 characters long; the
-- same rule as src/lib/spaces/space-rules.ts, so no other path can store a
-- name the screens would refuse.
ALTER TABLE "space" ADD CONSTRAINT "space_name_trimmed_and_short" CHECK (
  "name" = btrim("name") AND char_length("name") BETWEEN 1 AND 60
);

-- Active spaces' names are unique within a facility, ignoring case. Archived
-- spaces keep their names, so an archived "Court 1" can be replaced by a new
-- one. Two coordinators adding the same name at once can't both succeed.
CREATE UNIQUE INDEX "space_active_name_key" ON "space" ("facility_id", lower("name"))
  WHERE "archived_at" IS NULL;

-- Row-level security ----------------------------------------------------------

-- space: facility-owned. Spaces are archived, never deleted, so they keep
-- their history: the application role may not delete them. (Deleting a whole
-- facility still removes its spaces, through the foreign key.)
ALTER TABLE "space" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "space" FORCE ROW LEVEL SECURITY;
CREATE POLICY space_current_facility ON "space"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "space" TO grafiksport_app;
