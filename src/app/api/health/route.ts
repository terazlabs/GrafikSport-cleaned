import { database } from "@/lib/db/client";
import { checkHealth } from "@/lib/health";

// Checked by the smoke test on every deployment (smoke/deployment.spec.ts).
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const health = await checkHealth(database);
  return Response.json(health, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
