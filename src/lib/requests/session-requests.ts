import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { groupCoachIds, isUuid } from "@/lib/groups/groups";
import { notifySessionRequestDeclined } from "@/lib/notifications/notification-changes";
import { grantPlace, lockSessionPlaces, placeCount } from "@/lib/sessions/session-places";
import { decideAcceptRequest } from "@/lib/sessions/session-place-rules";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

import { endWaitingRequests } from "./request-ending";
import { checkDecline } from "./request-rules";
import type { RequestDecision, RequestResult } from "./requests";

export async function decideSessionRequest(
  tx: FacilityTransaction,
  input: {
    readonly actor: FacilityActor;
    readonly sessionId: string;
    readonly requestId: string;
    readonly decision: RequestDecision;
    readonly now: Date;
  },
): Promise<RequestResult> {
  if (!isUuid(input.sessionId) || !isUuid(input.requestId)) {
    return { ok: false, problems: ["notFound"] };
  }
  const facts = await lockSessionPlaces(tx, input.sessionId);
  if (facts === null) return { ok: false, problems: ["notFound"] };
  if (!mayActAsCoach(input.actor, await groupCoachIds(tx, facts.groupId))) {
    return { ok: false, problems: ["notFound"] };
  }

  const request = await tx.joinRequest.findFirst({
    where: { id: input.requestId, sessionId: facts.id, status: "WAITING" },
    select: { personId: true, makeUpCreditId: true },
  });
  if (request === null) return { ok: false, problems: ["notWaiting"] };

  if (input.decision.kind === "decline") {
    const choice = checkDecline(input.decision);
    if (!choice.ok) return { ok: false, problems: [...choice.problems] };
    // A declined make-up request gives its credit back (endWaitingRequests): it never took a place.
    const ended = await endWaitingRequests(tx, {
      where: { id: input.requestId, sessionId: facts.id },
      status: "DECLINED",
      decider: { personId: input.actor.personId },
      now: input.now,
      data: {
        declineReason: choice.code === null || choice.code === "OTHER" ? choice.reason : null,
        declineReasonCode: choice.code,
      },
    });
    if (ended !== 1) return { ok: false, problems: ["notWaiting"] };
    await notifySessionRequestDeclined(tx, {
      sessionId: facts.id,
      personId: request.personId,
      reason: choice.reason,
      reasonCode: choice.code,
      now: input.now,
    });
    return { ok: true, outcome: "declined" };
  }

  const { places, open } = await placeCount(tx, facts);
  const accept = decideAcceptRequest({
    onList: places.some((place) => place.personId === request.personId),
    sessionCancelled: facts.cancelled,
    sessionStarted: facts.startsAt.getTime() <= input.now.getTime(),
    groupEnded: facts.groupEnded,
    openPlaces: open,
    beyondCapacity: input.decision.beyondCapacity,
  });
  if (accept.kind === "refused") return { ok: false, problems: [accept.problem] };

  await grantPlace(tx, {
    sessionId: facts.id,
    personId: request.personId,
    requestId: input.requestId,
    makeUpCreditId: request.makeUpCreditId,
    decidedById: input.actor.personId,
    now: input.now,
  });
  return { ok: true, outcome: "accepted" };
}
