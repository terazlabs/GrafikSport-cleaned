
-- CreateEnum
CREATE TYPE "join_request_status" AS ENUM ('WAITING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "join_request" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "group_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "status" "join_request_status" NOT NULL DEFAULT 'WAITING',
    "decline_reason" TEXT,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "join_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "join_request_facility_id_group_id_status_created_at_idx" ON "join_request"("facility_id", "group_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "join_request_person_id_idx" ON "join_request"("person_id");

CREATE UNIQUE INDEX "join_request_one_waiting_key" ON "join_request" ("facility_id", "group_id", "person_id")
  WHERE "status" = 'WAITING';

-- AddForeignKey
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_facility_id_group_id_fkey" FOREIGN KEY ("facility_id", "group_id") REFERENCES "group"("facility_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A waiting request is undecided; every other one has been decided, and only a
-- declined one has a reason, of 1 to 300 characters (the app's limit,
-- src/lib/requests/request-rules.ts).
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_decision_check" CHECK (
  ("status" = 'WAITING' AND "decided_at" IS NULL AND "decided_by_id" IS NULL AND "decline_reason" IS NULL)
  OR ("status" <> 'WAITING' AND "decided_at" IS NOT NULL)
);
ALTER TABLE "join_request" ADD CONSTRAINT "join_request_reason_check" CHECK (
  ("status" = 'DECLINED' AND "decline_reason" IS NOT NULL AND char_length(btrim("decline_reason")) BETWEEN 1 AND 300)
  OR ("status" <> 'DECLINED' AND "decline_reason" IS NULL)
);

-- Row-level security ----------------------------------------------------------

-- join_request: facility-owned. A person may ask only at the facility they have
-- selected (the join page does), and it is their own request.
ALTER TABLE "join_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "join_request" FORCE ROW LEVEL SECURITY;
CREATE POLICY join_request_current_facility ON "join_request"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
-- No DELETE: requests are decided or withdrawn, never removed.
GRANT SELECT, INSERT, UPDATE ON "join_request" TO grafiksport_app;

DROP POLICY person_read ON "person";
CREATE POLICY person_read ON "person" FOR SELECT
  USING (
    current_facility_id() IS NULL
    OR EXISTS (
      SELECT 1 FROM "facility_role" AS r
      WHERE r."person_id" = "person"."id" AND r."facility_id" = current_facility_id()
    )
    OR EXISTS (
      SELECT 1 FROM "join_request" AS j
      WHERE j."person_id" = "person"."id"
        AND j."facility_id" = current_facility_id()
        AND j."status" = 'WAITING'
    )
  );
