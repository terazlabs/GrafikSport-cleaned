import type { PrismaClient } from "@/generated/prisma/client";

import { asCoordinator } from "./as-coordinator";
import {
  type AbsenceSettingIssue,
  type AbsenceSettings,
  checkAbsenceSettings,
  checkFacilityName,
  type FacilityNameProblem,
} from "./facility-rules";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

export interface FacilitySettings {
  readonly name: string;
  /**
   * Shown, never changed in the app: changing it would move every session,
   * so it stays an operator change.
   */
  readonly timeZone: string;
  readonly absenceNoticeHours: number;
  readonly makeUpValidityDays: number;
}

export type FacilityRename =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: FacilityNameProblem };

export type AbsenceSettingsSave =
  | { readonly ok: true; readonly settings: AbsenceSettings }
  | { readonly ok: false; readonly issues: readonly AbsenceSettingIssue[] };

export async function facilitySettings(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
): Promise<FacilitySettings> {
  return asCoordinator(db, signedIn, facilityId, (tx) =>
    tx.facility.findUniqueOrThrow({
      where: { id: facilityId },
      select: { name: true, timeZone: true, absenceNoticeHours: true, makeUpValidityDays: true },
    }),
  );
}

/** Changes the facility's name, if the new one is valid. */
export async function renameFacility(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  rawName: string,
): Promise<FacilityRename> {
  return asCoordinator(db, signedIn, facilityId, async (tx) => {
    const check = checkFacilityName(rawName);
    if (!check.ok) return check;
    await tx.facility.update({ where: { id: facilityId }, data: { name: check.name } });
    return check;
  });
}

export async function saveAbsenceSettings(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  input: { readonly noticeHours: unknown; readonly makeUpValidityDays: unknown },
): Promise<AbsenceSettingsSave> {
  return asCoordinator(db, signedIn, facilityId, async (tx) => {
    const check = checkAbsenceSettings(input);
    if (!check.ok) return check;
    await tx.facility.update({
      where: { id: facilityId },
      data: {
        absenceNoticeHours: check.settings.noticeHours,
        makeUpValidityDays: check.settings.makeUpValidityDays,
      },
    });
    return { ok: true, settings: check.settings };
  });
}
