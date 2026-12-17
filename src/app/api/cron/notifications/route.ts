import { authSettingsFromEnvironment } from "@/lib/auth/auth-settings";
import { isCronRequest } from "@/lib/cron/cron-request";
import { database } from "@/lib/db/client";
import { emailSenderFromEnvironment } from "@/lib/email/email-sender-from-environment";
import { sendAllQueuedNotifications } from "@/lib/notifications/notification-job";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (!isCronRequest(request.headers.get("authorization"), process.env["CRON_SECRET"])) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers });
  }

  const results = await sendAllQueuedNotifications(
    database(),
    {
      sender: emailSenderFromEnvironment(),
      appUrl: authSettingsFromEnvironment().baseURL,
      now: new Date(),
    },
    (facilityId, error) => {
      // Ids and the error's kind only: no personal data in logs (DESIGN.md → Security).
      console.error(
        `Notification sending failed for facility ${facilityId}:`,
        error instanceof Error ? error.name : "unknown error",
      );
    },
  );
  const facilitiesFailed = results.filter((result) => !result.ok).length;
  const totals = results.reduce(
    (sum, result) =>
      result.ok
        ? {
            sent: sum.sent + result.sent,
            failed: sum.failed + result.failed,
            retried: sum.retried + result.retried,
          }
        : sum,
    { sent: 0, failed: 0, retried: 0 },
  );
  return Response.json(
    {
      status: facilitiesFailed === 0 ? "ok" : "failed",
      facilities: results.length,
      facilitiesFailed,
      ...totals,
      results,
    },
    { status: facilitiesFailed === 0 ? 200 : 500, headers },
  );
}
