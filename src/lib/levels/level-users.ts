import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { groupLevelUser } from "@/lib/groups/group-level-user";

export interface LevelUser {
  /** What uses the levels, for error messages and tests (for example "group"). */
  readonly name: string;
  /** How many of its rows in the selected facility use the level. */
  countUsing(tx: FacilityTransaction, levelId: string): Promise<number>;
  /**
   * Moves all of its rows in the selected facility from one level to the
   * other, and returns how many moved. Runs before the old level is deleted,
   * so a foreign key that restricts deleting a used level is fine.
   */
  moveToLevel(tx: FacilityTransaction, fromLevelId: string, toLevelId: string): Promise<number>;
}

export const levelUsers: readonly LevelUser[] = [groupLevelUser];
