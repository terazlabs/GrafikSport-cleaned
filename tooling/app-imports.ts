/**
 * Lets an operator script run on Node.js directly (type stripping) while
 * importing the app's own modules: resolves the `@/` alias (tsconfig.json
 * `paths`) to `src/`, and extensionless relative imports, as in the generated
 * Prisma client, to their `.ts` file. Load it with `node --import`.
 *
 * Has no imports from the app itself, so it runs before anything needs it.
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const sourceRoot = pathToFileURL(fileURLToPath(new URL("../src/", import.meta.url))).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const aliased = specifier.startsWith("@/") ? sourceRoot + specifier.slice(2) : specifier;
    const local = aliased.startsWith("file:") || aliased.startsWith(".");
    if (local && !/\.[cm]?[jt]sx?$/.test(aliased) && context.parentURL !== undefined) {
      const base = new URL(aliased, context.parentURL).href;
      for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate, context);
      }
    }
    return nextResolve(aliased, context);
  },
});
