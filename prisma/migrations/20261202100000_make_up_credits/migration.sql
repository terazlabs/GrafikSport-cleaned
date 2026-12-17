
-- AlterEnum: a make-up is a second kind of session enrolment
-- (src/lib/sessions/session-places.ts). Its rows carry the credit they use.
ALTER TYPE "session_enrolment_kind" ADD VALUE 'MAKE_UP';

-- CreateEnum
CREATE TYPE "make_up_credit_source" AS ENUM ('IN_TIME_NOTICE', 'LATE_NOTICE_GRANTED', 'SESSION_CANCELLED');

-- CreateEnum
CREATE TYPE "make_up_credit_status" AS ENUM ('UNUSED', 'BOOKED', 'USED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "make_up_credit" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "person_id" UUID NOT NULL,
    "source" "make_up_credit_source" NOT NULL,
    "absence_notice_id" UUID,
    "missed_session_id" UUID NOT NULL,
    "missed_on" DATE NOT NULL,
    "expires_on" DATE NOT NULL,
    "status" "make_up_credit_status" NOT NULL DEFAULT 'UNUSED',
    "booked_session_id" UUID,
    "booked_at" TIMESTAMPTZ(3),
    "used_at" TIMESTAMPTZ(3),
    "withdrawn_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "make_up_credit_pkey" PRIMARY KEY ("id")
);

-- The composite key that the credit links in session_enrolment and join_request
-- reference, so a link can only point at a credit of its own facility.
CREATE UNIQUE INDEX "make_up_credit_facility_id_id_key" ON "make_up_credit"("facility_id", "id");

-- One credit per absence notice (a notice gives at most one credit). Credits
-- from session cancellations have no notice, and NULLs don't clash.
CREATE UNIQUE INDEX "make_up_credit_facility_id_absence_notice_id_key" ON "make_up_credit"("facility_id", "absence_notice_id");

-- CreateIndex
CREATE INDEX "make_up_credit_facility_id_person_id_status_idx" ON "make_up_credit"("facility_id", "person_id", "status");

-- CreateIndex
CREATE INDEX "make_up_credit_facility_id_missed_session_id_idx" ON "make_up_credit"("facility_id", "missed_session_id");

-- CreateIndex
CREATE INDEX "make_up_credit_facility_id_booked_session_id_idx" ON "make_up_credit"("facility_id", "booked_session_id");

-- CreateIndex
CREATE INDEX "make_up_credit_person_id_idx" ON "make_up_credit"("person_id");

-- The state, the booking and the dates agree. A booked credit names its
-- session and when it was booked; a used one says when; a withdrawn one too.
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_status_check" CHECK (
  ("status" = 'BOOKED') = ("booked_session_id" IS NOT NULL)
  AND ("status" = 'BOOKED') = ("booked_at" IS NOT NULL)
  AND ("status" = 'USED') = ("used_at" IS NOT NULL)
  AND ("status" = 'WITHDRAWN') = ("withdrawn_at" IS NOT NULL)
);

-- A credit from a notice names that notice; one from a cancelled session doesn't.
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_source_check" CHECK (
  ("source" = 'SESSION_CANCELLED') = ("absence_notice_id" IS NULL)
);

ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_expiry_check" CHECK ("expires_on" > "missed_on");

-- AddForeignKey
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: the missed session and the notice are of the same facility.
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_facility_id_missed_session_id_fkey" FOREIGN KEY ("facility_id", "missed_session_id") REFERENCES "session"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_facility_id_absence_notice_id_fkey" FOREIGN KEY ("facility_id", "absence_notice_id") REFERENCES "absence_notice"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: a booked credit's session is kept (sessions are cancelled,
-- never deleted, and a credit is not lost with its session).
ALTER TABLE "make_up_credit" ADD CONSTRAINT "make_up_credit_facility_id_booked_session_id_fkey" FOREIGN KEY ("facility_id", "booked_session_id") REFERENCES "session"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Links from places and requests to the credit they use ----------------------

-- AlterTable: a make-up place names its credit.
ALTER TABLE "session_enrolment" ADD COLUMN "make_up_credit_id" UUID;

-- A make-up place has a credit, and only a make-up place does.
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_make_up_check" CHECK (
  ("kind" = 'MAKE_UP') = ("make_up_credit_id" IS NOT NULL)
);

-- At most one active place per credit: a credit can't be used twice.
CREATE UNIQUE INDEX "session_enrolment_make_up_credit_active_key" ON "session_enrolment" ("facility_id", "make_up_credit_id")
  WHERE "cancelled_at" IS NULL AND "make_up_credit_id" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_facility_id_make_up_credit_id_fkey" FOREIGN KEY ("facility_id", "make_up_credit_id") REFERENCES "make_up_credit"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AlterTable: a request for a make-up names its credit.
ALTER TABLE "join_request" ADD COLUMN "make_up_credit_id" UUID;

-- A make-up request is a request for a session.
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_make_up_session_check" CHECK (
  "make_up_credit_id" IS NULL OR "session_id" IS NOT NULL
);

-- At most one waiting request per credit.
CREATE UNIQUE INDEX "join_request_make_up_credit_waiting_key" ON "join_request" ("facility_id", "make_up_credit_id")
  WHERE "status" = 'WAITING' AND "make_up_credit_id" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_facility_id_make_up_credit_id_fkey" FOREIGN KEY ("facility_id", "make_up_credit_id") REFERENCES "make_up_credit"("facility_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Row-level security ----------------------------------------------------------

-- make_up_credit: facility-owned. Credits are withdrawn or used, never removed,
-- so the application role may not delete them.
ALTER TABLE "make_up_credit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "make_up_credit" FORCE ROW LEVEL SECURITY;
CREATE POLICY make_up_credit_current_facility ON "make_up_credit"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "make_up_credit" TO grafiksport_app;
