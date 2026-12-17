"use client";

import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/forms/TextField";
import {
  groupCapacityMax,
  groupDescriptionMaxLength,
  groupNameMaxLength,
  type GroupProblem,
} from "@/lib/groups/group-rules";

/** Why a group form was refused, one message per problem. */
export function GroupProblems({ problems }: Readonly<{ problems: readonly GroupProblem[] }>) {
  const t = useTranslations("Groups.problems");
  if (problems.length === 0) return null;
  const limits = {
    nameMax: groupNameMaxLength,
    descriptionMax: groupDescriptionMaxLength,
    capacityMax: groupCapacityMax,
  };
  return (
    <FormMessage kind="error">
      {problems.map((problem) => t(problem, limits)).join(" ")}
    </FormMessage>
  );
}
