
-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM (
  'JOIN_REQUEST_ACCEPTED',
  'JOIN_REQUEST_DECLINED',
  'ADDED_TO_GROUP',
  'ADDED_TO_TEAM',
  'SESSION_MOVED',
  'SESSION_CANCELLED',
  'GROUP_TIME_CHANGED',
  'GROUP_ENDED'
);

-- CreateEnum
CREATE TYPE "notification_status" AS ENUM ('QUEUED', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "notification_queue" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "person_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "params" JSONB NOT NULL,
    "status" "notification_status" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_queue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_queue_facility_id_status_created_at_idx" ON "notification_queue"("facility_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "notification_queue_person_id_idx" ON "notification_queue"("person_id");

-- AddForeignKey
ALTER TABLE "notification_queue" ADD CONSTRAINT "notification_queue_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_queue" ADD CONSTRAINT "notification_queue_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules Prisma's schema can't express ----------------------------------------

ALTER TABLE "notification_queue"
  -- Tries are counted, never negative.
  ADD CONSTRAINT "notification_queue_attempts_check" CHECK ("attempts" >= 0),
  -- The parameters are a JSON object, as the kinds' readers expect.
  ADD CONSTRAINT "notification_queue_params_check" CHECK (jsonb_typeof("params") = 'object'),
  -- Sent exactly when it has a time of sending.
  ADD CONSTRAINT "notification_queue_sent_check" CHECK (("status" = 'SENT') = ("sent_at" IS NOT NULL)),
  -- A failed message says why it failed.
  ADD CONSTRAINT "notification_queue_failed_check" CHECK ("status" <> 'FAILED' OR "last_error" IS NOT NULL);

-- Row-level security ----------------------------------------------------------

-- notification_queue: facility-owned. The application role may queue, send
-- and mark messages, but never delete them, so what was sent stays on record.
ALTER TABLE "notification_queue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_queue" FORCE ROW LEVEL SECURITY;
CREATE POLICY notification_queue_current_facility ON "notification_queue"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE ON "notification_queue" TO grafiksport_app;
