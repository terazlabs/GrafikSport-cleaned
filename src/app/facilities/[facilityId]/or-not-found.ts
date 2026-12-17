import { notFound } from "next/navigation";

import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";

/**
 * Waits for `work`, showing "not found" if the person may not do it at this
 * facility: the same answer as for a facility that doesn't exist, so screens
 * don't reveal which facilities exist or what someone else's role allows.
 */
export async function orNotFound<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof FacilityAccessDeniedError) notFound();
    throw error;
  }
}
