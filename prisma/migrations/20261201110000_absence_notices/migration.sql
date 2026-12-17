
-- CreateEnum
CREATE TYPE "absence_notice_status" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- The composite key that "absence_notice" references, so a notice can only
-- point at a session of its own facility. (Session already has a unique key
-- that includes the times; this one is the plain facility and id.)
CREATE UNIQUE INDEX "session_facility_id_id_key" ON "session"("facility_id", "id");

-- CreateTable
CREATE TABLE "absence_notice" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "session_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "given_by_id" UUID NOT NULL,
    "given_at" TIMESTAMPTZ(3) NOT NULL,
    "in_time" BOOLEAN NOT NULL,
    "status" "absence_notice_status" NOT NULL DEFAULT 'ACTIVE',
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawn_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "absence_notice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "absence_notice_facility_id_id_key" ON "absence_notice"("facility_id", "id");

-- CreateIndex
CREATE INDEX "absence_notice_facility_id_session_id_idx" ON "absence_notice"("facility_id", "session_id");

-- CreateIndex
CREATE INDEX "absence_notice_person_id_idx" ON "absence_notice"("person_id");

CREATE UNIQUE INDEX "absence_notice_one_active_key" ON "absence_notice" ("facility_id", "session_id", "person_id")
  WHERE "status" = 'ACTIVE';

-- AddForeignKey
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_facility_id_session_id_fkey" FOREIGN KEY ("facility_id", "session_id") REFERENCES "session"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_given_by_id_fkey" FOREIGN KEY ("given_by_id") REFERENCES "person"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_withdrawn_by_id_fkey" FOREIGN KEY ("withdrawn_by_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A notice is active (nobody withdrew it) or withdrawn (someone did, and when).
ALTER TABLE "absence_notice" ADD CONSTRAINT "absence_notice_withdrawn_check" CHECK (
  ("status" = 'ACTIVE' AND "withdrawn_at" IS NULL AND "withdrawn_by_id" IS NULL)
  OR ("status" = 'WITHDRAWN' AND "withdrawn_at" IS NOT NULL)
);

-- Row-level security ----------------------------------------------------------

-- absence_notice: facility-owned. Notices are withdrawn, never removed, so the
-- application role may not delete them.
ALTER TABLE "absence_notice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "absence_notice" FORCE ROW LEVEL SECURITY;
CREATE POLICY absence_notice_current_facility ON "absence_notice"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "absence_notice" TO grafiksport_app;
