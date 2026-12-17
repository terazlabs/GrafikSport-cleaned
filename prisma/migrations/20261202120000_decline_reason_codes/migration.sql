
-- CreateEnum
CREATE TYPE "join_request_decline_reason" AS ENUM ('NO_PLACES', 'COACH_AWAY', 'HOLIDAY_BREAK', 'SUGGEST_OTHER', 'CONTACT_CLUB', 'OTHER');

-- AlterTable
ALTER TABLE "join_request" ADD COLUMN "decline_reason_code" "join_request_decline_reason";

-- A decline needs a reason: typed text, or a ready-made reason's code. The check
-- of 20261130150000_join_requests asked for typed text on every decline, so it
-- is replaced. "OTHER" always has its typed text; a code without text is kept
-- only for the ready-made reasons, whose words come from the message catalogs.
ALTER TABLE "join_request" DROP CONSTRAINT "join_request_reason_check";

ALTER TABLE "join_request" ADD CONSTRAINT "join_request_reason_check" CHECK (
  ("status" = 'DECLINED' AND (
    ("decline_reason" IS NOT NULL AND char_length(btrim("decline_reason")) BETWEEN 1 AND 300)
    OR "decline_reason_code" IS NOT NULL))
  OR ("status" <> 'DECLINED' AND "decline_reason" IS NULL AND "decline_reason_code" IS NULL)
);

ALTER TABLE "join_request" ADD CONSTRAINT "join_request_other_reason_check" CHECK (
  "decline_reason_code" IS DISTINCT FROM 'OTHER' OR "decline_reason" IS NOT NULL
);
