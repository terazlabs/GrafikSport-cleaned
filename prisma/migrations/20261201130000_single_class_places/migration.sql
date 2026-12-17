
-- AlterEnum: the two notification kinds for session requests
-- (src/lib/notifications/notification-kinds.ts). Each kind's text is in the
-- message catalogs.
ALTER TYPE "notification_kind" ADD VALUE 'SESSION_REQUEST_ACCEPTED';
ALTER TYPE "notification_kind" ADD VALUE 'SESSION_REQUEST_DECLINED';

-- CreateEnum
CREATE TYPE "session_enrolment_kind" AS ENUM ('DROP_IN');

-- CreateTable
CREATE TABLE "session_enrolment" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "session_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "kind" "session_enrolment_kind" NOT NULL,
    "join_request_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "session_enrolment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "session_enrolment_facility_id_session_id_idx" ON "session_enrolment"("facility_id", "session_id");

-- CreateIndex
CREATE INDEX "session_enrolment_person_id_idx" ON "session_enrolment"("person_id");

-- At most one active place per person and session. A cancelled one doesn't
-- count, so the person may sign up again afterwards.
CREATE UNIQUE INDEX "session_enrolment_one_active_key" ON "session_enrolment" ("facility_id", "session_id", "person_id")
  WHERE "cancelled_at" IS NULL;

-- AddForeignKey
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_facility_id_session_id_fkey" FOREIGN KEY ("facility_id", "session_id") REFERENCES "session"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_enrolment" ADD CONSTRAINT "session_enrolment_join_request_id_fkey" FOREIGN KEY ("join_request_id") REFERENCES "join_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Requests to join a session (join_request.session_id) ------------------------

-- AlterTable
ALTER TABLE "join_request" ADD COLUMN "session_id" UUID;

-- CreateIndex
CREATE INDEX "join_request_facility_id_session_id_status_created_at_idx" ON "join_request"("facility_id", "session_id", "status", "created_at");

-- AddForeignKey: a session request names a session of the same facility. A
-- group request has no session (the foreign key doesn't apply to a null).
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_facility_id_session_id_fkey" FOREIGN KEY ("facility_id", "session_id") REFERENCES "session"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The waiting-request key of 20261130150000_join_requests becomes two keys:
-- one waiting request per person and group (group requests), and one per
-- person and session (session requests). A person may wait for several
-- sessions of one group.
DROP INDEX "join_request_one_waiting_key";

CREATE UNIQUE INDEX "join_request_one_waiting_group_key" ON "join_request" ("facility_id", "group_id", "person_id")
  WHERE "status" = 'WAITING' AND "session_id" IS NULL;

CREATE UNIQUE INDEX "join_request_one_waiting_session_key" ON "join_request" ("facility_id", "session_id", "person_id")
  WHERE "status" = 'WAITING' AND "session_id" IS NOT NULL;

-- Row-level security ----------------------------------------------------------

-- session_enrolment: facility-owned. Places are cancelled, never removed, so the
-- application role may not delete them.
ALTER TABLE "session_enrolment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session_enrolment" FORCE ROW LEVEL SECURITY;
CREATE POLICY session_enrolment_current_facility ON "session_enrolment"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "session_enrolment" TO grafiksport_app;
