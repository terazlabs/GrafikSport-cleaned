import type { FacilityTransaction } from "@/lib/db/facility-scope";
import type { LocalDate } from "@/lib/groups/local-date";
import { issueCredit, returnCreditsBookedInto } from "@/lib/make-ups/make-up-credits";
import { endWaitingRequests } from "@/lib/requests/request-ending";

import { creditRecipients } from "./session-cancel-rules";

export async function releaseSessionPlaces(
  tx: FacilityTransaction,
  input: { readonly sessionIds: readonly string[]; readonly now: Date },
): Promise<void> {
  if (input.sessionIds.length === 0) return;
  const sessionIds = [...input.sessionIds];
  await tx.sessionEnrolment.updateMany({
    where: { sessionId: { in: sessionIds }, cancelledAt: null },
    data: { cancelledAt: input.now, updatedAt: input.now },
  });
  await endWaitingRequests(tx, {
    where: { sessionId: { in: sessionIds } },
    status: "CANCELLED",
    decider: "system",
    now: input.now,
  });
  await returnCreditsBookedInto(tx, sessionIds);
}

export async function giveCancellationCredits(
  tx: FacilityTransaction,
  input: {
    readonly sessionId: string;
    readonly memberIds: readonly string[];
    readonly localDate: LocalDate;
    readonly now: Date;
  },
): Promise<number> {
  const credited = await tx.makeUpCredit.findMany({
    where: { missedSessionId: input.sessionId, personId: { in: [...input.memberIds] } },
    select: { personId: true },
  });
  const recipients = creditRecipients(
    input.memberIds,
    credited.map((credit) => credit.personId),
  );
  const facility = await tx.facility.findFirstOrThrow({ select: { makeUpValidityDays: true } });
  for (const personId of recipients) {
    await issueCredit(tx, {
      personId,
      source: "SESSION_CANCELLED",
      absenceNoticeId: null,
      missedSessionId: input.sessionId,
      missedOn: input.localDate,
      validityDays: facility.makeUpValidityDays,
      now: input.now,
    });
  }
  return recipients.length;
}
