import { existsSync } from "node:fs";

import { defineConfig } from "prisma/config";

// Prisma 7 doesn't read .env itself. Load it when present, for local
// development; CI and Vercel set the variables directly.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // The owner role that runs migrations, never the application's role
    // (DATABASE_URL), which can't create tables or bypass row-level security.
    // Optional, so `prisma generate` works without a database.
    url: process.env["MIGRATE_DATABASE_URL"] ?? "",
  },
});
