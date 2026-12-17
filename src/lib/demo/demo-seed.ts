import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";

import type { FacilityRoleKind, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { LocalizedText } from "@/lib/content/localized-text";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import type { WeeklyTimeDraft } from "@/lib/groups/group-rules";
import { createGroup } from "@/lib/groups/groups";
import type { IsoDayOfWeek } from "@/lib/groups/weekly-time";
import { addMember, askToJoin } from "@/lib/requests/requests";
import { facilityIdsForJobs } from "@/lib/sessions/facility-jobs";
import { addSpace } from "@/lib/spaces/spaces";

/** The sign-in accounts. Their e-mails are where the demo data is found again. */
export const demoLogins = {
  coordinator: {
    label: "Coordinator",
    email: "coordinator@demo.test",
    password: "coordinator-demo-2026",
  },
  staffer: { label: "Staffer", email: "staffer@demo.test", password: "staffer-demo-2026" },
  member: { label: "Member", email: "member@demo.test", password: "member-demo-2026" },
} as const;

export const demoFacilityName = "Klub Tenisowy Demo";
const demoTimeZone = "Europe/Warsaw";
const demoEmailDomain = "@demo.test";
const demoSpaceNames = ["Kort 1", "Kort 2", "Kort 3", "Hala"] as const;

type DemoLoginKey = keyof typeof demoLogins;

interface DemoPerson {
  /** How the groups below refer to this person. */
  readonly key: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly email: string;
  /** Facility roles. A Coordinator is also Staff, as when a facility is created. */
  readonly roles: readonly FacilityRoleKind[];
  /** Set for the three people who sign in. */
  readonly login?: DemoLoginKey;
}

const demoPeople: readonly DemoPerson[] = [
  {
    key: "coordinator",
    givenName: "Ola",
    familyName: "Kowalska",
    email: demoLogins.coordinator.email,
    roles: ["COORDINATOR", "STAFF"],
    login: "coordinator",
  },
  {
    key: "staffer",
    givenName: "Tomasz",
    familyName: "Nowak",
    email: demoLogins.staffer.email,
    roles: ["STAFF"],
    login: "staffer",
  },
  {
    key: "member",
    givenName: "Anna",
    familyName: "Wiśniewska",
    email: demoLogins.member.email,
    roles: ["MEMBER"],
    login: "member",
  },
  {
    key: "marek",
    givenName: "Marek",
    familyName: "Zieliński",
    email: "marek.zielinski@demo.test",
    roles: ["COACH"],
  },
  {
    key: "kasia",
    givenName: "Kasia",
    familyName: "Lewandowska",
    email: "kasia.lewandowska@demo.test",
    roles: ["COACH"],
  },
  {
    key: "robert",
    givenName: "Robert",
    familyName: "Sowa",
    email: "robert.sowa@demo.test",
    roles: ["COACH"],
  },
  {
    key: "monika",
    givenName: "Monika",
    familyName: "Duda",
    email: "monika.duda@demo.test",
    roles: ["COACH"],
  },
  {
    key: "grzegorz",
    givenName: "Grzegorz",
    familyName: "Wilk",
    email: "grzegorz.wilk@demo.test",
    roles: ["COACH"],
  },
  {
    key: "piotr",
    givenName: "Piotr",
    familyName: "Mazur",
    email: "piotr.mazur@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "julia",
    givenName: "Julia",
    familyName: "Krawczyk",
    email: "julia.krawczyk@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "michal",
    givenName: "Michał",
    familyName: "Wójcik",
    email: "michal.wojcik@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "karolina",
    givenName: "Karolina",
    familyName: "Dąbrowska",
    email: "karolina.dabrowska@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "adam",
    givenName: "Adam",
    familyName: "Kaczmarek",
    email: "adam.kaczmarek@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "magda",
    givenName: "Magda",
    familyName: "Sikora",
    email: "magda.sikora@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "jan",
    givenName: "Jan",
    familyName: "Pawlak",
    email: "jan.pawlak@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "ewa",
    givenName: "Ewa",
    familyName: "Michalska",
    email: "ewa.michalska@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "jakub",
    givenName: "Jakub",
    familyName: "Lis",
    email: "jakub.lis@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "natalia",
    givenName: "Natalia",
    familyName: "Sobczak",
    email: "natalia.sobczak@demo.test",
    roles: ["MEMBER"],
  },
  {
    key: "pawel",
    givenName: "Paweł",
    familyName: "Zając",
    email: "pawel.zajac@demo.test",
    roles: ["MEMBER"],
  },
];

interface DemoWeeklyTime {
  readonly dayOfWeek: IsoDayOfWeek;
  /** Minutes after midnight, in the facility's local time. */
  readonly startMinute: number;
  readonly durationMinutes: number;
  /** One of demoSpaceNames. */
  readonly space: (typeof demoSpaceNames)[number];
}

interface DemoGroup {
  readonly name: LocalizedText;
  readonly description: LocalizedText | null;
  /** Index into the facility's levels, lowest first: 0 Entry, 1 Medium, 2 Advanced. */
  readonly level: number;
  readonly capacity: number;
  /** Keys of people with the Coach role. */
  readonly coaches: readonly string[];
  readonly weeklyTimes: readonly DemoWeeklyTime[];
  /** Keys of people who are members from the next class. */
  readonly members: readonly string[];
  /** Keys of people with a waiting request to join. */
  readonly requests: readonly string[];
}

const demoGroups: readonly DemoGroup[] = [
  {
    name: { pl: "Tenis dla początkujących", en: "Tennis for beginners", uk: null },
    description: {
      pl: "Pierwsze kroki na korcie: chwyt rakiety, odbicia i gra z podania.",
      en: "First steps on court: grip, rallies and serving.",
      uk: null,
    },
    level: 0,
    capacity: 8,
    coaches: ["marek"],
    weeklyTimes: [
      { dayOfWeek: 2, startMinute: 18 * 60, durationMinutes: 60, space: "Kort 1" },
      { dayOfWeek: 4, startMinute: 18 * 60, durationMinutes: 60, space: "Kort 1" },
    ],
    members: ["member", "piotr", "julia", "michal", "karolina", "adam"],
    requests: ["pawel"],
  },
  {
    name: { pl: "Tenis średniozaawansowany", en: "Intermediate tennis", uk: null },
    description: null,
    level: 1,
    capacity: 6,
    coaches: ["kasia"],
    weeklyTimes: [
      { dayOfWeek: 1, startMinute: 19 * 60, durationMinutes: 90, space: "Kort 2" },
      { dayOfWeek: 3, startMinute: 19 * 60, durationMinutes: 90, space: "Kort 2" },
    ],
    members: ["magda", "jan", "ewa"],
    requests: ["member"],
  },
  {
    name: { pl: "Tenis zaawansowany", en: "Advanced tennis", uk: null },
    description: {
      pl: "Gra taktyczna i turnieje wewnętrzne.",
      en: "Tactical play and internal tournaments.",
      uk: null,
    },
    level: 2,
    capacity: 4,
    coaches: ["marek", "kasia"],
    weeklyTimes: [{ dayOfWeek: 6, startMinute: 10 * 60, durationMinutes: 90, space: "Kort 3" }],
    members: ["jakub", "natalia"],
    requests: [],
  },
  {
    name: { pl: "Dzieci – grupa A", en: "Kids – group A", uk: null },
    description: null,
    level: 0,
    capacity: 8,
    coaches: ["robert"],
    weeklyTimes: [
      { dayOfWeek: 1, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 1" },
      { dayOfWeek: 3, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 1" },
      { dayOfWeek: 5, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 1" },
    ],
    members: [],
    requests: [],
  },
  {
    name: { pl: "Dzieci – grupa B", en: "Kids – group B", uk: null },
    description: null,
    level: 0,
    capacity: 8,
    coaches: ["monika"],
    weeklyTimes: [
      { dayOfWeek: 1, startMinute: 17 * 60, durationMinutes: 60, space: "Kort 2" },
      { dayOfWeek: 3, startMinute: 17 * 60, durationMinutes: 60, space: "Kort 2" },
      { dayOfWeek: 5, startMinute: 17 * 60, durationMinutes: 60, space: "Kort 2" },
    ],
    members: [],
    requests: [],
  },
  {
    name: { pl: "Dzieci – grupa C", en: "Kids – group C", uk: null },
    description: null,
    level: 0,
    capacity: 8,
    coaches: ["grzegorz"],
    weeklyTimes: [
      { dayOfWeek: 1, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 3" },
      { dayOfWeek: 3, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 3" },
      { dayOfWeek: 5, startMinute: 16 * 60, durationMinutes: 60, space: "Kort 3" },
    ],
    members: [],
    requests: [],
  },
  {
    name: { pl: "Kondycja na hali", en: "Fitness in the hall", uk: null },
    description: {
      pl: "Kondycja i rozciąganie przed grą.",
      en: "Fitness and stretching before play.",
      uk: null,
    },
    level: 0,
    capacity: 12,
    coaches: ["grzegorz"],
    weeklyTimes: [
      { dayOfWeek: 1, startMinute: 7 * 60, durationMinutes: 60, space: "Hala" },
      { dayOfWeek: 3, startMinute: 7 * 60, durationMinutes: 60, space: "Hala" },
      { dayOfWeek: 5, startMinute: 7 * 60, durationMinutes: 60, space: "Hala" },
    ],
    members: ["julia", "adam", "karolina"],
    requests: [],
  },
  {
    name: { pl: "Tenis seniorów", en: "Tennis for seniors", uk: null },
    description: null,
    level: 1,
    capacity: 8,
    coaches: ["monika"],
    weeklyTimes: [
      { dayOfWeek: 2, startMinute: 10 * 60, durationMinutes: 60, space: "Kort 2" },
      { dayOfWeek: 4, startMinute: 10 * 60, durationMinutes: 60, space: "Kort 2" },
    ],
    members: ["jan", "ewa"],
    requests: [],
  },
  {
    name: { pl: "Tenis – trening rozwojowy", en: "Tennis – development", uk: null },
    description: null,
    level: 1,
    capacity: 6,
    coaches: ["kasia"],
    weeklyTimes: [
      { dayOfWeek: 2, startMinute: 18 * 60, durationMinutes: 60, space: "Kort 3" },
      { dayOfWeek: 4, startMinute: 18 * 60, durationMinutes: 60, space: "Kort 3" },
    ],
    members: ["jakub"],
    requests: [],
  },
  {
    name: { pl: "Tenis wieczorowy", en: "Evening tennis", uk: null },
    description: null,
    level: 1,
    capacity: 8,
    coaches: ["robert"],
    weeklyTimes: [
      { dayOfWeek: 2, startMinute: 20 * 60, durationMinutes: 60, space: "Hala" },
      { dayOfWeek: 4, startMinute: 20 * 60, durationMinutes: 60, space: "Hala" },
    ],
    members: ["michal", "piotr"],
    requests: [],
  },
  {
    name: { pl: "Tenis rekreacyjny", en: "Recreational tennis", uk: null },
    description: null,
    level: 0,
    capacity: 8,
    coaches: ["robert"],
    weeklyTimes: [{ dayOfWeek: 6, startMinute: 8 * 60, durationMinutes: 60, space: "Kort 1" }],
    members: ["natalia"],
    requests: [],
  },
  {
    name: { pl: "Tenis weekendowy", en: "Weekend tennis", uk: null },
    description: null,
    level: 0,
    capacity: 8,
    coaches: ["grzegorz"],
    weeklyTimes: [{ dayOfWeek: 6, startMinute: 8 * 60, durationMinutes: 60, space: "Kort 2" }],
    members: ["magda"],
    requests: [],
  },
];

/**
 * How long each seed transaction may run. Prisma's default is 5 s, and the seed
 * runs about a hundred writes and several password hashes in one transaction, which
 * takes longer than 30 s against a remote database from a Vercel build (the build
 * log: "A query cannot be executed on an expired transaction").
 */
const seedTransactionTimeoutMs = 10 * 60_000;

/**
 * Replaces the demo data with what this file says now, and writes it again.
 * Every run removes the demo facility and the demo people first, so anything
 * added to the data here, and anything changed in the demo, is overwritten
 * by the next run (in production, by the next deployment that sets
 * SEED_DEMO_DATA=true).
 *
 * `db` must be the application's client (DATABASE_URL, the `grafiksport_app`
 * role), so row-level security applies exactly as it does in the app. The
 * database owner would see every facility, and the app's rules (a name
 * already taken, the facility's time zone) would then read other facilities'
 * data. The seed therefore fails in the same places the app would.
 *
 * It runs in three steps. First the old demo data is removed, facility first,
 * since the people hold its roles. The people and their logins are global
 * rows, which row-level security lets through only with no facility selected,
 * so they are written next, in one transaction. Then the facility and
 * everything in it are written in one transaction with the facility selected
 * (DESIGN.md design principle 6): either all of that exists afterwards or none
 * of it does. A run that stops half-way leaves what it removed or wrote, and
 * the next run replaces it all.
 */
export async function seedDemoData(
  db: PrismaClient,
  owner: PrismaClient,
  now: Date,
): Promise<{ readonly facilityId: string }> {
  await removeDemoData(owner);

  const personIds = await db.$transaction((tx) => createPeopleAndLogins(tx), {
    timeout: seedTransactionTimeoutMs,
  });

  const facilityId = randomUUID();
  await withFacility(
    db,
    facilityId,
    async (tx) => {
      await tx.facility.create({
        data: { id: facilityId, name: demoFacilityName, timeZone: demoTimeZone },
      });
      await createRoles(tx, personIds);
      const spaceIds = await createSpaces(tx);
      const levels = await tx.proficiencyLevel.findMany({
        orderBy: { position: "asc" },
        select: { id: true },
      });
      await createGroups(tx, {
        personIds,
        spaceIds,
        levelIds: levels.map((level) => level.id),
        now,
      });
    },
    { timeout: seedTransactionTimeoutMs },
  );
  return { facilityId };
}

/**
 * Removes the demo data a previous run wrote: the demo facility, and the
 * people whose e-mail ends in `@demo.test`, with their logins.
 *
 * The owner's client does this, because the application's role may not delete
 * groups, spaces or sessions. The facility is found through `facilityIdsForJobs`
 * (the only way to list facilities with no facility selected), and only a
 * facility named as the demo, with a demo person in a role there, is removed.
 *
 * Its rows are deleted child first. A facility delete doesn't cascade through
 * everything: the foreign keys from groups to levels and rooms, and from group
 * coaches to roles, are NO ACTION, so the database refuses a delete that
 * reaches them in the wrong order. The people come last, with no facility
 * selected, since their rows are global.
 */
async function removeDemoData(owner: PrismaClient): Promise<void> {
  for (const facilityId of await facilityIdsForJobs(owner)) {
    await withFacility(
      owner,
      facilityId,
      async (tx) => {
        const demo = await tx.facility.count({
          where: {
            id: facilityId,
            name: demoFacilityName,
            roles: { some: { person: { email: { endsWith: demoEmailDomain } } } },
          },
        });
        if (demo === 0) return;

        await tx.sessionCoach.deleteMany({ where: { facilityId } });
        await tx.session.deleteMany({ where: { facilityId } });
        await tx.joinRequest.deleteMany({ where: { facilityId } });
        await tx.groupMembership.deleteMany({ where: { facilityId } });
        await tx.groupCoach.deleteMany({ where: { facilityId } });
        await tx.groupWeeklyTime.deleteMany({ where: { facilityId } });
        await tx.group.deleteMany({ where: { facilityId } });
        await tx.teamInvitation.deleteMany({ where: { facilityId } });
        await tx.space.deleteMany({ where: { facilityId } });
        await tx.proficiencyLevel.deleteMany({ where: { facilityId } });
        await tx.facilityRole.deleteMany({ where: { facilityId } });
        await tx.facility.delete({ where: { id: facilityId } });
      },
      { timeout: seedTransactionTimeoutMs },
    );
  }
  await owner.person.deleteMany({ where: { email: { endsWith: demoEmailDomain } } });
}

/** The people, with their sign-in accounts where they have one. No facility selected. */
async function createPeopleAndLogins(tx: Prisma.TransactionClient): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const person of demoPeople) {
    const { id: personId } = await tx.person.create({
      data: { givenName: person.givenName, familyName: person.familyName, email: person.email },
      select: { id: true },
    });
    ids.set(person.key, personId);
    if (person.login !== undefined) {
      const login = demoLogins[person.login];
      await createLogin(tx, {
        personId,
        name: `${person.givenName} ${person.familyName}`,
        email: login.email,
        password: login.password,
      });
    }
  }
  return ids;
}

/** Each person's facility roles, with the facility selected. */
async function createRoles(
  tx: FacilityTransaction,
  personIds: ReadonlyMap<string, string>,
): Promise<void> {
  for (const person of demoPeople) {
    const personId = lookup(personIds, person.key, "person");
    for (const kind of person.roles) {
      await tx.facilityRole.create({ data: { personId, kind } });
    }
  }
}

/**
 * A sign-in account the way Better Auth stores an e-mail and password login:
 * a user with a verified address, and a "credential" account holding the
 * scrypt hash. Signing in works straight away, with no e-mail to confirm.
 */
async function createLogin(
  tx: Prisma.TransactionClient,
  login: {
    readonly personId: string;
    readonly name: string;
    readonly email: string;
    readonly password: string;
  },
): Promise<void> {
  const { id: userId } = await tx.authUser.create({
    data: { name: login.name, email: login.email, emailVerified: true, personId: login.personId },
    select: { id: true },
  });
  await tx.authAccount.create({
    data: {
      accountId: userId,
      providerId: "credential",
      userId,
      password: await hashPassword(login.password),
    },
  });
}

async function createSpaces(tx: FacilityTransaction): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const name of demoSpaceNames) {
    const change = await addSpace(tx, name);
    if (!change.ok) throw new Error(`The demo court "${name}" was refused (${change.problem}).`);
    ids.set(name, change.space.id);
  }
  return ids;
}

async function createGroups(
  tx: FacilityTransaction,
  input: {
    readonly personIds: ReadonlyMap<string, string>;
    readonly spaceIds: ReadonlyMap<string, string>;
    readonly levelIds: readonly string[];
    readonly now: Date;
  },
): Promise<void> {
  const personOf = (key: string): string => lookup(input.personIds, key, "person");
  for (const group of demoGroups) {
    const levelId = input.levelIds[group.level];
    if (levelId === undefined) throw new Error("The demo facility has no level for a demo group.");
    const weeklyTimes: WeeklyTimeDraft[] = group.weeklyTimes.map((time) => ({
      id: null,
      dayOfWeek: time.dayOfWeek,
      startMinute: time.startMinute,
      durationMinutes: time.durationMinutes,
      spaceId: lookup(input.spaceIds, time.space, "court"),
    }));
    // The app's own rules check the draft and generate the sessions.
    const { groupId } = await createGroup(
      tx,
      {
        name: group.name,
        description: group.description,
        capacity: group.capacity,
        levelId,
        enrollmentMode: "MEMBERS",
        coachIds: group.coaches.map(personOf),
        weeklyTimes,
      },
      input.now,
    );

    for (const key of group.members) {
      const result = await addMember(tx, {
        groupId,
        personId: personOf(key),
        beyondCapacity: false,
        now: input.now,
      });
      if (!result.ok) throw new Error(`A demo member was refused (${result.problems.join(", ")}).`);
    }
    for (const key of group.requests) {
      const result = await askToJoin(tx, { groupId, personId: personOf(key), now: input.now });
      if (!result.ok)
        throw new Error(`A demo request was refused (${result.problems.join(", ")}).`);
    }
  }
}

function lookup(ids: ReadonlyMap<string, string>, key: string, what: string): string {
  const id = ids.get(key);
  if (id === undefined) throw new Error(`The demo data names an unknown ${what}: ${key}.`);
  return id;
}
