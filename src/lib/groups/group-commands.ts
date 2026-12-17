import type { PrismaClient } from "@/generated/prisma/client";
import {
  type FacilityAccess,
  FacilityAccessDeniedError,
  requireFacilityAccess,
} from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";
import { listLevels, type ProficiencyLevel } from "@/lib/levels/levels";
import { type ChoosableSpace, listChoosableSpaces } from "@/lib/spaces/spaces";
import { rolesThatMay } from "@/lib/team/permissions";

import { canManageGroups, canSetGroupLevel } from "./group-access";
import { GroupChangeError, type GroupDraft, type GroupProblem } from "./group-rules";
import {
  type CoachChoice,
  createGroup,
  endGroup,
  facilityToday,
  findGroup,
  type Group,
  groupCoachIds,
  listCoachChoices,
  listGroups,
  lockGroup,
  setGroupLevel,
  updateGroup,
} from "./groups";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The outcome of a change a person was allowed to try. */
export type GroupChangeResult<T = undefined> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly GroupProblem[] };

async function asResult<T>(work: () => Promise<T>): Promise<GroupChangeResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof GroupChangeError) return { ok: false, problems: error.problems };
    throw error;
  }
}

function asManager(db: Database, signedIn: SignedIn, facilityId: string): Promise<FacilityAccess> {
  return requireFacilityAccess(db, signedIn, facilityId, rolesThatMay("manageGroups"));
}

/** The facility's groups, for everyone with a role there. */
export async function groupsScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
): Promise<{ readonly canManage: boolean; readonly groups: Group[] }> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  const groups = await withFacility(db, access.facilityId, async (tx) =>
    listGroups(tx, await facilityToday(tx, now)),
  );
  return { canManage: canManageGroups(access.roles), groups };
}

/**
 * One group, for everyone with a role at the facility, with what this person
 * may change: everything (coordinators), its level (its coaches), or nothing.
 * Null when there is no such group at the facility.
 */
export async function groupScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  now: Date,
): Promise<{
  readonly group: Group;
  readonly canManage: boolean;
  readonly canSetLevel: boolean;
  readonly levels: ProficiencyLevel[];
} | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, async (tx) => {
    const group = await findGroup(tx, groupId, await facilityToday(tx, now));
    if (group === null) return null;
    const running = group.endedAt === null;
    const canSetLevel =
      running &&
      canSetGroupLevel(
        access,
        group.coaches.map((coach) => coach.personId),
      );
    return {
      group,
      canManage: running && canManageGroups(access.roles),
      canSetLevel,
      levels: canSetLevel ? await listLevels(tx) : [],
    };
  });
}

/** What the group form offers a coordinator to choose from. */
export interface GroupFormChoices {
  readonly levels: ProficiencyLevel[];
  readonly spaces: ChoosableSpace[];
  readonly coaches: CoachChoice[];
}

/**
 * The choices for the group form, and the group itself when changing one
 * (null for an unknown group). Coordinators only.
 */
export async function groupFormScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string | null,
  now: Date,
): Promise<{ readonly choices: GroupFormChoices; readonly group: Group | null }> {
  const access = await asManager(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, async (tx) => ({
    choices: {
      levels: await listLevels(tx),
      spaces: await listChoosableSpaces(tx),
      coaches: await listCoachChoices(tx),
    },
    group: groupId === null ? null : await findGroup(tx, groupId, await facilityToday(tx, now)),
  }));
}

/** Creates a group. Coordinators only. */
export async function createGroupAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  draft: GroupDraft,
  now: Date,
): Promise<GroupChangeResult<{ readonly groupId: string }>> {
  const access = await asManager(db, signedIn, facilityId);
  return asResult(() => withFacility(db, access.facilityId, (tx) => createGroup(tx, draft, now)));
}

/** Changes everything about a group. Coordinators only. */
export async function updateGroupAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  draft: GroupDraft,
  now: Date,
): Promise<GroupChangeResult> {
  const access = await asManager(db, signedIn, facilityId);
  return asResult(async () => {
    await withFacility(db, access.facilityId, (tx) => updateGroup(tx, groupId, draft, now));
    return undefined;
  });
}

/** Ends a group. Coordinators only. */
export async function endGroupAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  now: Date,
): Promise<GroupChangeResult> {
  const access = await asManager(db, signedIn, facilityId);
  return asResult(async () => {
    await withFacility(db, access.facilityId, (tx) => endGroup(tx, groupId, now));
    return undefined;
  });
}

export async function setGroupLevelAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  levelId: string,
): Promise<GroupChangeResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return asResult(async () => {
    await withFacility(db, access.facilityId, async (tx) => {
      const locked = await lockGroup(tx, groupId);
      if (locked === null || !canSetGroupLevel(access, await groupCoachIds(tx, groupId))) {
        throw new FacilityAccessDeniedError("role-not-allowed");
      }
      await setGroupLevel(tx, groupId, levelId);
    });
    return undefined;
  });
}
