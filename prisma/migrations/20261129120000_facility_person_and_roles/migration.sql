
-- The application role. Created without LOGIN: each environment gives it a
-- login and password outside the migrations, so no password is committed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'grafiksport_app') THEN
    CREATE ROLE grafiksport_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA "public" TO grafiksport_app;

-- The facility selected for the current transaction, or NULL if none is.
-- An invalid value raises an error instead of matching anything.
CREATE FUNCTION current_facility_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.facility_id', true), '')::uuid $$;

GRANT EXECUTE ON FUNCTION current_facility_id() TO grafiksport_app;

-- CreateEnum
CREATE TYPE "facility_role_kind" AS ENUM ('STAFF', 'COORDINATOR', 'COACH', 'MEMBER', 'PARENT');

-- CreateTable
CREATE TABLE "facility" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL DEFAULT 'Europe/Warsaw',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "facility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person" (
    "id" UUID NOT NULL,
    "given_name" TEXT NOT NULL,
    "family_name" TEXT NOT NULL,
    "date_of_birth" DATE,
    "email" TEXT,
    "phone" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facility_role" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "person_id" UUID NOT NULL,
    "kind" "facility_role_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facility_role_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "person_email_key" ON "person"("email");

-- CreateIndex
CREATE INDEX "facility_role_person_id_idx" ON "facility_role"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "facility_role_facility_id_person_id_kind_key" ON "facility_role"("facility_id", "person_id", "kind");

-- AddForeignKey
ALTER TABLE "facility_role" ADD CONSTRAINT "facility_role_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facility_role" ADD CONSTRAINT "facility_role_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security ----------------------------------------------------------

-- facility: a facility sees and changes only its own row. A new facility is
-- created by selecting its new id first.
ALTER TABLE "facility" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "facility" FORCE ROW LEVEL SECURITY;
CREATE POLICY facility_current_facility ON "facility"
  USING ("id" = current_facility_id())
  WITH CHECK ("id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "facility" TO grafiksport_app;

-- facility_role: facility-owned.
ALTER TABLE "facility_role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "facility_role" FORCE ROW LEVEL SECURITY;
CREATE POLICY facility_role_current_facility ON "facility_role"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "facility_role" TO grafiksport_app;

ALTER TABLE "person" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "person" FORCE ROW LEVEL SECURITY;
CREATE POLICY person_read ON "person" FOR SELECT
  USING (
    current_facility_id() IS NULL
    OR EXISTS (
      SELECT 1 FROM "facility_role" AS r
      WHERE r."person_id" = "person"."id" AND r."facility_id" = current_facility_id()
    )
  );
CREATE POLICY person_insert_global ON "person" FOR INSERT
  WITH CHECK (current_facility_id() IS NULL);
CREATE POLICY person_update_global ON "person" FOR UPDATE
  USING (current_facility_id() IS NULL)
  WITH CHECK (current_facility_id() IS NULL);
CREATE POLICY person_delete_global ON "person" FOR DELETE
  USING (current_facility_id() IS NULL);
GRANT SELECT, INSERT, UPDATE, DELETE ON "person" TO grafiksport_app;
