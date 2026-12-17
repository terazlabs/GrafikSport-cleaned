import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { withFacility } from "@/lib/db/facility-scope";

import { checkFacilityName, isFacilityTimeZone } from "./facility-rules";

export interface NewFacility {
  readonly name: string;
  readonly timeZone: string;
  /** The e-mail of an existing person, who becomes its Coordinator and Staff. */
  readonly coordinatorEmail: string;
}

export type CreateFacilityProblem =
  "invalidName" | "invalidTimeZone" | "personNotFound" | "ambiguousPerson";

/**
 * Thrown before anything is written, with a message for the operator. (No
 * parameter properties: the script runs this file on Node.js's type
 * stripping, which doesn't support them.)
 */
export class CreateFacilityError extends Error {
  override readonly name = "CreateFacilityError";
  readonly problem: CreateFacilityProblem;

  constructor(problem: CreateFacilityProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

/**
 * Creates a facility with its name and time zone, and gives an existing
 * person (found by e-mail, ignoring case) its Coordinator and Staff roles.
 * The person is looked up with no facility selected, as they are global; the
 * facility and roles are written in one transaction with the new facility
 * selected explicitly (DESIGN.md design principle 6), so either all of it
 * exists afterwards or none of it does.
 */
export async function createFacilityWithCoordinator(
  db: PrismaClient,
  input: NewFacility,
): Promise<{ readonly facilityId: string; readonly personId: string }> {
  const name = checkFacilityName(input.name);
  if (!name.ok) {
    throw new CreateFacilityError("invalidName", "The facility needs a name of 1–100 characters.");
  }
  if (!isFacilityTimeZone(input.timeZone)) {
    throw new CreateFacilityError(
      "invalidTimeZone",
      `"${input.timeZone}" isn't an IANA time zone name, such as Europe/Warsaw.`,
    );
  }

  const people = await db.person.findMany({
    where: { email: { equals: input.coordinatorEmail.trim(), mode: "insensitive" } },
    select: { id: true },
    take: 2,
  });
  const [person, another] = people;
  if (person === undefined) {
    throw new CreateFacilityError(
      "personNotFound",
      "No person has that e-mail. They need to create an account first.",
    );
  }
  if (another !== undefined) {
    throw new CreateFacilityError(
      "ambiguousPerson",
      "More than one person has that e-mail, differing only in case. Fix the data first.",
    );
  }

  const facilityId = randomUUID();
  await withFacility(db, facilityId, async (tx) => {
    await tx.facility.create({
      data: { id: facilityId, name: name.name, timeZone: input.timeZone },
    });
    await tx.facilityRole.createMany({
      data: [
        { personId: person.id, kind: "COORDINATOR" },
        { personId: person.id, kind: "STAFF" },
      ],
    });
  });
  return { facilityId, personId: person.id };
}
