import type { Choice } from "@/components/groups/GroupForm";
import type { AppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import type { GroupFormChoices } from "@/lib/groups/group-commands";

/** The group form's choices, named in the person's language. */
export function formChoices(
  choices: GroupFormChoices,
  locale: AppLocale,
): { levels: Choice[]; spaces: Choice[]; coaches: Choice[] } {
  return {
    levels: choices.levels.map((level) => ({
      id: level.id,
      name: pickForLocale(level.name, locale),
    })),
    spaces: choices.spaces.map((space) => ({ id: space.id, name: space.name })),
    coaches: choices.coaches.map((coach) => ({
      id: coach.personId,
      name: `${coach.givenName} ${coach.familyName}`,
    })),
  };
}
