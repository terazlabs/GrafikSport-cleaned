# Setup and Operations

**Last Updated:** 2026-12-17

## Requirements

- **Node.js 26.** The exact allowed range is in the `engines` field of `package.json`.
- **pnpm.** The version is set in the `packageManager` field of `package.json`. Install it once with `npm install --global pnpm`.
- **Docker,** for the local PostgreSQL database used in development and tests.
- **PostgreSQL 19.** Docker provides it locally; Neon provides it in production.
- **Accounts for a live installation:** Vercel (hosting) and Neon (database). A Google account is needed only if Google sign-in is wanted.

## Setup

1. Get the source code.
2. Install the dependencies: `pnpm install`. This also generates the database client.
3. Copy `.env.example` to `.env`. The defaults work with the local Docker database.
4. Start the local database: `pnpm db:up`.
5. Create the local database and apply the schema: `pnpm db:migrate`.
6. Give the application's database role a login, once. Choose a password for the role, and put it in `DATABASE_URL` as well:

   ```bash
   docker compose exec db psql -U grafiksport -d grafiksport_dev -c "alter role grafiksport_app login password '<choose-a-password>'"
   ```

7. Create the first facility, with its time zone and the e-mail address of its first coordinator:

   ```bash
   pnpm facility:create --name "Klub" --time-zone Europe/Warsaw --coordinator <email>
   ```

## Configuration

The system reads its settings from environment variables. Locally they are kept in `.env`. In production they are set on the hosting platform only.

| Setting | What it controls | Needed |
| --- | --- | --- |
| `DATABASE_URL` | Connection of the running application, as the restricted application role | Always |
| `MIGRATE_DATABASE_URL` | Connection used only to apply database migrations, as the database owner | For migrations |
| `TEST_DATABASE_URL` | An optional database for the tests. Its name must end in `_test`, because every test run drops and recreates it | Optional |
| `BETTER_AUTH_URL` | The public address of the site, used in sign-in links | Production |
| `BETTER_AUTH_SECRET` | Secret used to sign sessions | Production |
| `AUTH_REQUIRE_EMAIL_VERIFICATION` | Temporary. When set to `false`, e-mail sign-ups can sign in without confirming their address | Optional |
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | Enable Google sign-in. The option appears only when both are set | Optional |
| `CRON_SECRET` | Bearer token that the scheduled jobs require. Without it they refuse every request | Production |
| `EMAIL_DEVELOPMENT_INBOX` | Folder where e-mails are written outside production | Optional |

Secrets are never committed to the source code, and never pasted into a ticket or a chat.

## Running

1. Start the local database: `pnpm db:up`.
2. Start the application: `pnpm dev`.
3. Open http://localhost:3000 in a browser.
4. Confirm the database connection: open http://localhost:3000/api/health. It answers `{"status":"ok"}` when the application reaches its database with the application role.

## Tests

- **`pnpm test:unit`:** quick tests of the booking rules and other logic. Needs no database.
- **`pnpm test:integration`:** tests against PostgreSQL. It starts the local database first, so Docker must be running.
- **`pnpm test`:** unit and integration tests together.
- **`pnpm test:coverage`:** the same tests, failing if coverage of facility data access is below 90%.
- **`pnpm test:e2e`:** builds the application and runs browser tests at a phone screen size. The first run needs `pnpm exec playwright install chromium`.
- **`pnpm check`:** formatting, linting, type checks and tests with coverage. Run it before sending a change.
- **`pnpm db:down`:** stops the local database. Its data is discarded.

## Deployment

1. Every change is reviewed in a pull request. Vercel builds a preview for it, with its own database branch, and a smoke test checks the preview.
2. When a change is merged to the main branch, Vercel builds the production version.
3. The build fails unless Node.js has the major version set in `package.json`. After a successful build, it applies the database migrations as the database owner, and then makes the new version live. The previous version serves requests until then.
4. A migration must work with the version that is already live. A change that removes or renames data is therefore made in two releases: first add the new structure, then remove the old one in a later release.
5. After each successful deployment, a smoke test checks the home page, the health route, the security headers and the content security policy.

The scheduled jobs run daily: the class generator at 02:15 UTC and the notification sender at 07:00 UTC. On Vercel's free plan the notification sender runs once a day; on a paid plan it runs every 15 minutes.

## Troubleshooting

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| The application stops at start with a database connection error | The local database is not running, or `DATABASE_URL` is wrong | Run `pnpm db:up`, then check `DATABASE_URL` in `.env` |
| The application cannot connect to the database after setup | The application role has no login yet | Run the command in setup step 6 |
| The health route answers with an error status | The application connects with the database owner role instead of the application role | Set `DATABASE_URL` to the application role's connection |
| A deployment fails while applying migrations | `MIGRATE_DATABASE_URL` is missing or wrong, or a migration does not fit the live version | Check `MIGRATE_DATABASE_URL`. Split the change into two releases if needed |
| The scheduled jobs refuse every request | `CRON_SECRET` is missing, or does not match the value the scheduler sends | Set `CRON_SECRET` on the hosting platform |
| Sign-in fails in production | `BETTER_AUTH_URL` or `BETTER_AUTH_SECRET` is not set | Set both on the hosting platform |
| The Google sign-in button is missing | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is not set | Set both |
| `pnpm test:e2e` cannot start a browser | The Chromium browser for Playwright is not installed | Run `pnpm exec playwright install chromium` |
