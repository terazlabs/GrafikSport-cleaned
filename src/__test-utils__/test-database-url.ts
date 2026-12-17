/**
 * Connection string for the test database started by `pnpm db:up` (compose.yaml),
 * as its owner, a superuser. Override with TEST_DATABASE_URL to point the tests
 * at another instance; its database name must end in `_test`, because every
 * run drops and recreates it.
 */
export function testDatabaseUrl(): string {
  return (
    process.env["TEST_DATABASE_URL"] ??
    "postgresql://grafiksport:grafiksport@localhost:5433/grafiksport_test"
  );
}

/** The application's role (created by the migrations) and its test-only password. */
export const appRole = { user: "grafiksport_app", password: "grafiksport_app" } as const;

/**
 * The same test database, as the application's role: the role the app uses in
 * production, which can't bypass row-level security.
 */
export function testAppDatabaseUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.username = appRole.user;
  url.password = appRole.password;
  url.searchParams.delete("password");
  return url.toString();
}

/**
 * The database name in a test database URL, if the test run may drop and
 * recreate it: only names ending in `_test`, so a mistyped TEST_DATABASE_URL
 * can't wipe a development or production database.
 */
export function ownedTestDatabaseName(url: string): string {
  const name = URL.canParse(url) ? decodeURIComponent(new URL(url).pathname.slice(1)) : "";
  if (!name.endsWith("_test")) {
    throw new Error(
      `Refusing to recreate the test database ${describeDatabaseUrl(url)}: ` +
        "its name must end in `_test`.",
    );
  }
  return name;
}

/**
 * Names a database for error messages as host:port/database. Never includes
 * the user name, password or query string (which can also carry a password).
 */
export function describeDatabaseUrl(url: string): string {
  if (!URL.canParse(url)) return "<unparseable TEST_DATABASE_URL>";
  const { hostname, port, pathname } = new URL(url);
  return `${hostname}:${port === "" ? "5432" : port}${pathname}`;
}

/**
 * The end-to-end tests' own database, next to the integration tests' one on
 * the same server, so the two suites never drop each other's data:
 * `grafiksport_test` becomes `grafiksport_e2e_test`.
 */
export function e2eTestDatabaseUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.pathname = `/${ownedTestDatabaseName(url.toString()).replace(/_test$/, "_e2e_test")}`;
  return url.toString();
}

/** The end-to-end database as the application's role, for the app under test. */
export function e2eAppDatabaseUrl(): string {
  const url = new URL(e2eTestDatabaseUrl());
  url.username = appRole.user;
  url.password = appRole.password;
  url.searchParams.delete("password");
  return url.toString();
}
