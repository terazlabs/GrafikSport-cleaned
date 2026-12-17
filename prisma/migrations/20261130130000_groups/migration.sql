
-- CreateEnum
CREATE TYPE "group_enrollment_mode" AS ENUM ('MEMBERS', 'DROP_INS', 'BOTH');

-- CreateTable
CREATE TABLE "group" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "name_pl" TEXT NOT NULL,
    "name_en" TEXT,
    "name_uk" TEXT,
    "description_pl" TEXT,
    "description_en" TEXT,
    "description_uk" TEXT,
    "capacity" INTEGER NOT NULL,
    "level_id" UUID NOT NULL,
    "enrollment_mode" "group_enrollment_mode" NOT NULL DEFAULT 'MEMBERS',
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_weekly_time" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "group_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "space_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "group_weekly_time_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_coach" (
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "group_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "coach_role" "facility_role_kind" NOT NULL DEFAULT 'COACH',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_coach_pkey" PRIMARY KEY ("group_id","person_id")
);

-- CreateTable
CREATE TABLE "group_membership" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "group_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "group_membership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "group_facility_id_level_id_idx" ON "group"("facility_id", "level_id");

-- CreateIndex
CREATE UNIQUE INDEX "group_facility_id_id_key" ON "group"("facility_id", "id");

-- CreateIndex
CREATE INDEX "group_weekly_time_facility_id_group_id_idx" ON "group_weekly_time"("facility_id", "group_id");

-- CreateIndex
CREATE INDEX "group_weekly_time_facility_id_space_id_idx" ON "group_weekly_time"("facility_id", "space_id");

-- CreateIndex
CREATE INDEX "group_coach_facility_id_person_id_coach_role_idx" ON "group_coach"("facility_id", "person_id", "coach_role");

-- CreateIndex
CREATE INDEX "group_membership_facility_id_group_id_idx" ON "group_membership"("facility_id", "group_id");

-- CreateIndex
CREATE INDEX "group_membership_person_id_idx" ON "group_membership"("person_id");

-- AddForeignKey
ALTER TABLE "group" ADD CONSTRAINT "group_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group" ADD CONSTRAINT "group_facility_id_level_id_fkey" FOREIGN KEY ("facility_id", "level_id") REFERENCES "proficiency_level"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_weekly_time" ADD CONSTRAINT "group_weekly_time_facility_id_group_id_fkey" FOREIGN KEY ("facility_id", "group_id") REFERENCES "group"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_weekly_time" ADD CONSTRAINT "group_weekly_time_facility_id_space_id_fkey" FOREIGN KEY ("facility_id", "space_id") REFERENCES "space"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_coach" ADD CONSTRAINT "group_coach_facility_id_group_id_fkey" FOREIGN KEY ("facility_id", "group_id") REFERENCES "group"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_coach" ADD CONSTRAINT "group_coach_facility_id_person_id_coach_role_fkey" FOREIGN KEY ("facility_id", "person_id", "coach_role") REFERENCES "facility_role"("facility_id", "person_id", "kind") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_membership" ADD CONSTRAINT "group_membership_facility_id_group_id_fkey" FOREIGN KEY ("facility_id", "group_id") REFERENCES "group"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_membership" ADD CONSTRAINT "group_membership_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules Prisma's schema can't express -----------------------------------------

-- Names and descriptions: trimmed by the app (src/lib/content/localized-text.ts)
-- and a missing translation stored as NULL; these keep blank text out anyway.
-- A description is optional, but a translated one needs the Polish version.
ALTER TABLE "group"
  ADD CONSTRAINT "group_name_pl_not_blank" CHECK (btrim("name_pl") <> ''),
  ADD CONSTRAINT "group_name_en_not_blank" CHECK ("name_en" IS NULL OR btrim("name_en") <> ''),
  ADD CONSTRAINT "group_name_uk_not_blank" CHECK ("name_uk" IS NULL OR btrim("name_uk") <> ''),
  ADD CONSTRAINT "group_description_pl_not_blank" CHECK ("description_pl" IS NULL OR btrim("description_pl") <> ''),
  ADD CONSTRAINT "group_description_en_not_blank" CHECK ("description_en" IS NULL OR btrim("description_en") <> ''),
  ADD CONSTRAINT "group_description_uk_not_blank" CHECK ("description_uk" IS NULL OR btrim("description_uk") <> ''),
  ADD CONSTRAINT "group_description_has_polish" CHECK (
    "description_pl" IS NOT NULL OR ("description_en" IS NULL AND "description_uk" IS NULL)
  ),
  ADD CONSTRAINT "group_capacity_positive" CHECK ("capacity" >= 1);

-- A weekly time is a day (ISO: 1 = Monday … 7 = Sunday), a start in minutes
-- after midnight, and a length that ends the class by midnight: the same
-- rule as src/lib/groups/weekly-time.ts.
ALTER TABLE "group_weekly_time"
  ADD CONSTRAINT "group_weekly_time_day_of_week" CHECK ("day_of_week" BETWEEN 1 AND 7),
  ADD CONSTRAINT "group_weekly_time_start_minute" CHECK ("start_minute" BETWEEN 0 AND 1439),
  ADD CONSTRAINT "group_weekly_time_duration" CHECK (
    "duration_minutes" >= 1 AND "start_minute" + "duration_minutes" <= 1440
  );

-- The coach_role column exists only so the foreign key can name the Coach
-- role: it can't hold anything else.
ALTER TABLE "group_coach"
  ADD CONSTRAINT "group_coach_role_is_coach" CHECK ("coach_role" = 'COACH');

-- A membership covers the dates from starts_on up to (not including) ends_on.
-- Joining and leaving before the first class leaves an empty range.
ALTER TABLE "group_membership"
  ADD CONSTRAINT "group_membership_ends_after_start" CHECK ("ends_on" IS NULL OR "ends_on" >= "starts_on");

-- At most one open membership per person and group, so a double click or a
-- retried request can't make someone a member twice (DESIGN.md → How the
-- Hard Rules Are Enforced: "No duplicates").
CREATE UNIQUE INDEX "group_membership_one_open_key" ON "group_membership" ("group_id", "person_id")
  WHERE "ends_on" IS NULL;

-- Row-level security ----------------------------------------------------------

-- group: facility-owned. Groups are ended, never deleted (their sessions and
-- memberships keep their history), so the application role may not delete
-- them.
ALTER TABLE "group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "group" FORCE ROW LEVEL SECURITY;
CREATE POLICY group_current_facility ON "group"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "group" TO grafiksport_app;

-- group_weekly_time: facility-owned. A coordinator removes a weekly time by
-- deleting it; sessions already generated keep their own times.
ALTER TABLE "group_weekly_time" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "group_weekly_time" FORCE ROW LEVEL SECURITY;
CREATE POLICY group_weekly_time_current_facility ON "group_weekly_time"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "group_weekly_time" TO grafiksport_app;

-- group_coach: facility-owned. Changing a group's coaches adds and deletes
-- rows; a row is never changed in place.
ALTER TABLE "group_coach" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "group_coach" FORCE ROW LEVEL SECURITY;
CREATE POLICY group_coach_current_facility ON "group_coach"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, DELETE ON "group_coach" TO grafiksport_app;

-- group_membership: facility-owned. Leaving sets ends_on; the row stays, so
-- past sessions still list the member. The application role may not delete.
ALTER TABLE "group_membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "group_membership" FORCE ROW LEVEL SECURITY;
CREATE POLICY group_membership_current_facility ON "group_membership"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "group_membership" TO grafiksport_app;
