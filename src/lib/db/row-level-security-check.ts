import type pg from "pg";

/**
 * Tables that are deliberately left without row-level security. The
 * application role has no privileges on them.
 */
export const tablesWithoutRowLevelSecurity: readonly string[] = ["_prisma_migrations"];

export interface RowLevelSecurityProblem {
  readonly table: string;
  readonly problem: "not enabled" | "not forced" | "no policies";
}

export async function findRowLevelSecurityProblems(
  client: Pick<pg.ClientBase, "query">,
  schema = "public",
): Promise<RowLevelSecurityProblem[]> {
  const { rows } = await client.query<{
    table: string;
    enabled: boolean;
    forced: boolean;
    policies: number;
  }>(
    `select c.relname as table,
            c.relrowsecurity as enabled,
            c.relforcerowsecurity as forced,
            (select count(*)::int from pg_catalog.pg_policy p where p.polrelid = c.oid) as policies
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p')
      order by c.relname`,
    [schema],
  );

  return rows
    .filter((row) => !tablesWithoutRowLevelSecurity.includes(row.table))
    .flatMap((row): RowLevelSecurityProblem[] => {
      if (!row.enabled) return [{ table: row.table, problem: "not enabled" }];
      if (!row.forced) return [{ table: row.table, problem: "not forced" }];
      if (row.policies === 0) return [{ table: row.table, problem: "no policies" }];
      return [];
    });
}
