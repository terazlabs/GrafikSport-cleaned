import type { GroupScheduleListener } from "@/lib/groups/group-schedule";

import { endWaitingRequests } from "./request-ending";

export const joinRequestCanceller: GroupScheduleListener = {
  name: "join requests",
  async groupChanged(tx, groupId, change, now) {
    if (change.kind !== "ended") return;
    await endWaitingRequests(tx, {
      where: { groupId },
      status: "CANCELLED",
      decider: "system",
      now,
    });
  },
};
