import type { LevelUser } from "@/lib/levels/level-users";

export const groupLevelUser: LevelUser = {
  name: "group",
  countUsing(tx, levelId) {
    return tx.group.count({ where: { levelId } });
  },
  async moveToLevel(tx, fromLevelId, toLevelId) {
    const { count } = await tx.group.updateMany({
      where: { levelId: fromLevelId },
      data: { levelId: toLevelId },
    });
    return count;
  },
};
