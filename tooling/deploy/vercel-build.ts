import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

type Environment = Readonly<Record<string, string | undefined>>;

/** The major version an `engines.node` range such as ">=26.0.0 <27.0.0" or "26.x" requires. */
export function requiredNodeMajor(enginesRange: string): number {
  const majors = [...enginesRange.matchAll(/(?:^|[\s>=^~])(\d+)(?=[.\sx]|$)/g)].map((m) =>
    Number(m[1]),
  );
  const lowest = majors[0];
  if (lowest === undefined)
    throw new Error(`Can't read a Node.js major version from "${enginesRange}".`);
  return lowest;
}

export function checkNodeMajor(runningVersion: string, enginesRange: string): void {
  const required = requiredNodeMajor(enginesRange);
  const running = Number(runningVersion.replace(/^v/, "").split(".")[0]);
  if (running !== required) {
    throw new Error(
      `Node.js ${runningVersion} is running, but package.json engines requires ${String(required)}. ` +
        "Set the Node.js version in the Vercel project, or change engines and CI together.",
    );
  }
}

function present(env: Environment, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

function missing(names: readonly string[], env: Environment): string[] {
  return names.filter((name) => present(env, name) === undefined);
}

/**
 * The owner connection string for this deployment's database.
 *
 * - **Preview:** the Neon integration gives every pull request its own branch and
 *   sets that branch's direct host (`PGHOST_UNPOOLED`) and database (`PGDATABASE`).
 *   The owner's name and password come from Vercel's Preview variables; Neon
 *   copies roles and their passwords into each branch from its parent, `preview`.
 *   A fixed `MIGRATE_DATABASE_URL` is refused here, because it would migrate
 *   one shared database instead of the pull request's own branch.
 * - **Production** (and anything else): `MIGRATE_DATABASE_URL`, set in Vercel.
 */
export function migrationDatabaseUrl(env: Environment): string {
  if (env["VERCEL_ENV"] === "preview") {
    if (present(env, "MIGRATE_DATABASE_URL") !== undefined) {
      throw new Error(
        "MIGRATE_DATABASE_URL is set for a preview deployment. Remove it from Vercel's Preview " +
          "variables: previews migrate their own Neon branch, from PGHOST_UNPOOLED.",
      );
    }
    const needed = [
      "PGHOST_UNPOOLED",
      "PGDATABASE",
      "MIGRATE_DATABASE_USER",
      "MIGRATE_DATABASE_PASSWORD",
    ];
    const absent = missing(needed, env);
    if (absent.length > 0) {
      throw new Error(
        `A preview deployment needs ${absent.join(", ")} to migrate its database branch. ` +
          "Check the Neon integration and Vercel's Preview variables.",
      );
    }
    const url = new URL("postgresql://localhost");
    url.hostname = env["PGHOST_UNPOOLED"] ?? "";
    url.pathname = `/${env["PGDATABASE"] ?? ""}`;
    url.username = env["MIGRATE_DATABASE_USER"] ?? "";
    url.password = env["MIGRATE_DATABASE_PASSWORD"] ?? "";
    url.searchParams.set("sslmode", "verify-full");
    return url.toString();
  }

  const url = present(env, "MIGRATE_DATABASE_URL");
  if (url === undefined) {
    throw new Error(
      `MIGRATE_DATABASE_URL is not set for the ${env["VERCEL_ENV"] ?? "unknown"} environment. ` +
        "Set it in Vercel: the owner role on the direct (not -pooler) endpoint.",
    );
  }
  return url;
}

/** The pnpm scripts the deployment runs, in order: migrations only after a successful build. */
export const deploySteps = ["db:generate", "build", "db:deploy"] as const;

export const demoDataStep = "demo:seed";

/** This deployment's steps, in order: the demo data only when it opted in. */
export function stepsFor(env: Environment): readonly string[] {
  return env["SEED_DEMO_DATA"] === "true" ? [...deploySteps, demoDataStep] : deploySteps;
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): void {
  const result = spawnSync(command, args, { stdio: "inherit", env });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${String(result.status)}.`);
  }
}

function main(): void {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
    engines?: { node?: string };
  };
  checkNodeMajor(process.version, manifest.engines?.node ?? "");
  console.log(
    `Node.js ${process.version}, deploying to ${process.env["VERCEL_ENV"] ?? "unknown"}.`,
  );

  // Fail before building if the database can't be reached by name.
  const migrateUrl = migrationDatabaseUrl(process.env);

  for (const step of stepsFor(process.env)) {
    // Only the migration step, and the demo data's removal of its old rows, get the owner's connection string.
    const env =
      step === "db:deploy" || step === demoDataStep
        ? { ...process.env, MIGRATE_DATABASE_URL: migrateUrl }
        : process.env;
    run("pnpm", [step], env);
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
