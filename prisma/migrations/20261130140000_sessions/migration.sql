
-- The exclusion constraints compare uuids with = in a GiST index. A trusted
-- extension: the database owner may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "session_clock_issue" AS ENUM ('NONEXISTENT', 'AMBIGUOUS');

-- CreateTable
CREATE TABLE "session" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "group_id" UUID NOT NULL,
    "weekly_time_id" UUID NOT NULL,
    "week_of" DATE NOT NULL,
    "local_date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "space_id" UUID NOT NULL,
    "capacity" INTEGER NOT NULL,
    "clock_issue" "session_clock_issue",
    "moved" BOOLEAN NOT NULL DEFAULT false,
    "own_coaches" BOOLEAN NOT NULL DEFAULT false,
    "own_capacity" BOOLEAN NOT NULL DEFAULT false,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_coach" (
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "session_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "cancelled" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_coach_pkey" PRIMARY KEY ("session_id","person_id")
);

-- CreateIndex
CREATE INDEX "session_facility_id_starts_at_idx" ON "session"("facility_id", "starts_at");

-- CreateIndex
CREATE INDEX "session_facility_id_group_id_starts_at_idx" ON "session"("facility_id", "group_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "session_weekly_time_id_week_of_key" ON "session"("weekly_time_id", "week_of");

-- CreateIndex
CREATE UNIQUE INDEX "session_facility_id_id_starts_at_ends_at_cancelled_key" ON "session"("facility_id", "id", "starts_at", "ends_at", "cancelled");

-- CreateIndex
CREATE INDEX "session_coach_facility_id_person_id_idx" ON "session_coach"("facility_id", "person_id");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_facility_id_group_id_fkey" FOREIGN KEY ("facility_id", "group_id") REFERENCES "group"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_facility_id_space_id_fkey" FOREIGN KEY ("facility_id", "space_id") REFERENCES "space"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_coach" ADD CONSTRAINT "session_coach_facility_id_session_id_starts_at_ends_at_can_fkey" FOREIGN KEY ("facility_id", "session_id", "starts_at", "ends_at", "cancelled") REFERENCES "session"("facility_id", "id", "starts_at", "ends_at", "cancelled") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_coach" ADD CONSTRAINT "session_coach_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules Prisma's schema can't express -----------------------------------------

ALTER TABLE "session"
  ADD CONSTRAINT "session_ends_after_start" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "session_capacity_positive" CHECK ("capacity" >= 1),
  -- week_of is a Monday (ISO day 1).
  ADD CONSTRAINT "session_week_of_monday" CHECK (extract(isodow FROM "week_of") = 1),
  ADD CONSTRAINT "session_cancelled_when" CHECK ("cancelled" = ("cancelled_at" IS NOT NULL)),
  -- No court or space used twice at overlapping times. Ranges are [start,
  -- end), so one class may start when the last one ends. DEFERRABLE, but
  -- checked at once unless a transaction defers it: regenerating a group's
  -- sessions after its weekly times are swapped moves them one by one, and
  -- only the end result has to be free (src/lib/sessions/).
  ADD CONSTRAINT "session_space_not_double_booked" EXCLUDE USING gist (
    "space_id" WITH =,
    tstzrange("starts_at", "ends_at") WITH &&
  ) WHERE (NOT "cancelled") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "session_coach"
  -- No coach at two sessions at overlapping times, at one facility. (A
  -- person coaching at two facilities is two facilities' business; this
  -- constraint never compares their rows.)
  ADD CONSTRAINT "session_coach_not_double_booked" EXCLUDE USING gist (
    "facility_id" WITH =,
    "person_id" WITH =,
    tstzrange("starts_at", "ends_at") WITH &&
  ) WHERE (NOT "cancelled") DEFERRABLE INITIALLY IMMEDIATE;

-- Row-level security ----------------------------------------------------------

-- session: facility-owned. Sessions are cancelled, never deleted (deleting
-- the group's facility still cascades), so the application role may not
-- delete them.
ALTER TABLE "session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session" FORCE ROW LEVEL SECURITY;
CREATE POLICY session_current_facility ON "session"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "session" TO grafiksport_app;

-- session_coach: facility-owned. Changing a session's coaches adds and
-- deletes rows; the copied times change only through the foreign key.
ALTER TABLE "session_coach" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session_coach" FORCE ROW LEVEL SECURITY;
CREATE POLICY session_coach_current_facility ON "session_coach"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, DELETE ON "session_coach" TO grafiksport_app;

-- Listing facilities for scheduled jobs ---------------------------------------

-- A scheduled job (session generation, DESIGN.md → Scheduled Jobs) works
-- through every facility, selecting each one explicitly in turn (design
-- principle 6). To know which there are, it needs their ids, which the
-- facility policy hides while no facility is selected. This role and
-- function show exactly that and nothing more: ids, no names or settings.

-- The role that owns facility_ids_for_jobs(). NOLOGIN: nobody connects as it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_roles WHERE rolname = 'grafiksport_facility_lister'
  ) THEN
    CREATE ROLE grafiksport_facility_lister
      NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
EXCEPTION
  -- Created meanwhile by a migration of another database on the same server.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA "public" TO grafiksport_facility_lister;
GRANT SELECT ("id") ON "facility" TO grafiksport_facility_lister;
CREATE POLICY facility_list_for_jobs ON "facility" FOR SELECT
  TO grafiksport_facility_lister USING (true);

-- Every facility's id, in a stable order. Runs with no facility selected, as
-- a job does before it selects the first one.
CREATE FUNCTION facility_ids_for_jobs() RETURNS SETOF uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  IF current_facility_id() IS NOT NULL THEN
    RAISE EXCEPTION 'facility_ids_for_jobs() runs with no facility selected';
  END IF;
  RETURN QUERY SELECT f.id FROM public.facility AS f ORDER BY f.id;
END
$$;

-- Hand the function to its role (as for accept_team_invitations()).
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'grafiksport_facility_lister', 'SET') THEN
    EXECUTE format('GRANT grafiksport_facility_lister TO %I', current_user);
  END IF;
END
$$;
GRANT CREATE ON SCHEMA "public" TO grafiksport_facility_lister;
ALTER FUNCTION facility_ids_for_jobs() OWNER TO grafiksport_facility_lister;
REVOKE CREATE ON SCHEMA "public" FROM grafiksport_facility_lister;

REVOKE ALL ON FUNCTION facility_ids_for_jobs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION facility_ids_for_jobs() TO grafiksport_app;
