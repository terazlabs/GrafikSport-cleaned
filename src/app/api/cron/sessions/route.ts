import { isCronRequest } from "@/lib/cron/cron-request";
import { database } from "@/lib/db/client";
import { generateAllSessions } from "@/lib/sessions/facility-jobs";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (!isCronRequest(request.headers.get("authorization"), process.env["CRON_SECRET"])) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers });
  }

  const results = await generateAllSessions(database(), new Date(), (facilityId, error) => {
    // Ids and the error's kind only: no personal data in logs (DESIGN.md → Security).
    console.error(
      `Session generation failed for facility ${facilityId}:`,
      error instanceof Error ? error.name : "unknown error",
    );
  });
  const failed = results.filter((result) => !result.ok).length;
  return Response.json(
    { status: failed === 0 ? "ok" : "failed", facilities: results.length, failed, results },
    { status: failed === 0 ? 200 : 500, headers },
  );
}
