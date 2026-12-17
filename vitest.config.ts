import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "src/lib/db/**/*.ts",
        "src/lib/auth/facility-access.ts",
        "src/lib/levels/**/*.ts",
        "src/lib/content/**/*.ts",
        "src/lib/spaces/**/*.ts",
        "src/lib/facility-settings/**/*.ts",
        "src/lib/team/**/*.ts",
        "src/lib/groups/**/*.ts",
        "src/lib/sessions/**/*.ts",
        "src/lib/cron/**/*.ts",
        "src/lib/requests/**/*.ts",
        "src/lib/absences/**/*.ts",
        "src/lib/notifications/**/*.ts",
        "src/lib/make-ups/**/*.ts",
        "src/lib/today/**/*.ts",
        "src/lib/my-week/**/*.ts",
      ],
      exclude: ["**/*.test.ts"],
      reporter: ["text", "html"],
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tooling/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
          // No wall-clock time in fast tests (TESTING.md principle 4).
          env: { TZ: "UTC" },
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["src/**/*.integration.test.ts"],
          globalSetup: ["src/__test-utils__/database-ready.global-setup.ts"],
          env: { TZ: "UTC" },
          testTimeout: 15_000,
        },
      },
    ],
  },
});
