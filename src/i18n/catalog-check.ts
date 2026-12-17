type Catalog = Readonly<Record<string, unknown>>;

export type CatalogProblem =
  | { kind: "missing"; catalog: string; key: string }
  | { kind: "empty"; catalog: string; key: string }
  | { kind: "not-text"; catalog: string; key: string }
  | { kind: "text-and-group"; key: string };

export function findCatalogProblems(catalogs: Readonly<Record<string, Catalog>>): CatalogProblem[] {
  const problems: CatalogProblem[] = [];
  const entriesByCatalog = Object.entries(catalogs).map(
    ([name, catalog]) => [name, flatten(catalog)] as const,
  );

  const allKeys = new Set<string>();
  for (const [, entries] of entriesByCatalog) {
    for (const key of entries.keys()) {
      allKeys.add(key);
    }
  }

  for (const key of [...allKeys].sort()) {
    const groupInSome = entriesByCatalog.some(([, entries]) => entries.get(key) === GROUP);
    const textInSome = entriesByCatalog.some(([, entries]) => {
      const value = entries.get(key);
      return value !== undefined && value !== GROUP;
    });
    if (groupInSome && textInSome) {
      problems.push({ kind: "text-and-group", key });
      continue;
    }

    for (const [catalog, entries] of entriesByCatalog) {
      const value = entries.get(key);
      if (value === undefined) {
        problems.push({ kind: "missing", catalog, key });
      } else if (value === GROUP) {
        // Its texts are checked under their own keys.
      } else if (typeof value !== "string") {
        problems.push({ kind: "not-text", catalog, key });
      } else if (value.trim() === "") {
        problems.push({ kind: "empty", catalog, key });
      }
    }
  }

  return problems;
}

export function describeCatalogProblem(problem: CatalogProblem): string {
  switch (problem.kind) {
    case "missing":
      return `"${problem.key}" is missing from the ${problem.catalog} catalog`;
    case "empty":
      return `"${problem.key}" is empty in the ${problem.catalog} catalog`;
    case "not-text":
      return `"${problem.key}" isn't a text in the ${problem.catalog} catalog`;
    case "text-and-group":
      return `"${problem.key}" is a text in some catalogs and a group of texts in others`;
  }
}

const GROUP = Symbol("group of texts");

/** Every key, dotted (`Shell.language`), with its value; groups are kept as `GROUP`. */
function flatten(catalog: Catalog, prefix = ""): Map<string, unknown> {
  const entries = new Map<string, unknown>();
  for (const [name, value] of Object.entries(catalog)) {
    const key = prefix + name;
    if (isGroup(value)) {
      entries.set(key, GROUP);
      for (const [childKey, childValue] of flatten(value, `${key}.`)) {
        entries.set(childKey, childValue);
      }
    } else {
      entries.set(key, value);
    }
  }
  return entries;
}

function isGroup(value: unknown): value is Catalog {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
