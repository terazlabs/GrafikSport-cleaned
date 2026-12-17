import type { PrismaClient } from "@/generated/prisma/client";

export const applicationRole = "grafiksport_app";

export type Health =
  | { readonly status: "ok" }
  | { readonly status: "unavailable"; readonly reason: "database" | "database role" };

/**
 * Whether the app reaches its database, and as the application's role: a role
 * that can't bypass row-level security. A deployment wired to the owner role
 * (for example by the Neon integration) would otherwise work while silently
 * skipping facility separation. Touches no facility table, so the plain client
 * is right here.
 *
 * Says only what is wrong, never why: no host, role or error text.
 */
export async function checkHealth(connect: () => Pick<PrismaClient, "$queryRaw">): Promise<Health> {
  let rows: { role: string; bypasses: boolean }[];
  try {
    rows = await connect().$queryRaw<{ role: string; bypasses: boolean }[]>`
      select current_user::text as role, (rolsuper or rolbypassrls) as bypasses
        from pg_catalog.pg_roles
       where rolname = current_user`;
  } catch (error) {
    console.error("Health check: the database can't be reached.", error);
    return { status: "unavailable", reason: "database" };
  }
  const row = rows[0];
  if (row?.role !== applicationRole || row.bypasses) {
    console.error("Health check: the app is connected as the wrong database role.");
    return { status: "unavailable", reason: "database role" };
  }
  return { status: "ok" };
}
