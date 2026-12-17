import type { PrismaClient } from "@/generated/prisma/client";
import { withFacility, type FacilityTransaction } from "@/lib/db/facility-scope";
import {
  type EmailMessage,
  type EmailSender,
  EmailNotConfiguredError,
} from "@/lib/email/email-sender";
import { facilityIdsForJobs } from "@/lib/sessions/facility-jobs";

import { type NotificationContent, readContent } from "./notification-kinds";
import { notificationEmail } from "./notification-texts";
import { describeFailure, maxSendAttempts, statusAfterFailedTry } from "./notification-retry";

type Database = Pick<PrismaClient, "$transaction" | "$queryRaw" | "person">;

export interface NotificationJobOptions {
  /** Where messages go: the environment's sender (email-sender-from-environment.ts). */
  readonly sender: EmailSender;
  /** The app's public address, for the links in the texts. */
  readonly appUrl: string;
  /** The moment of this run, for the times the job records. */
  readonly now: Date;
  /** Longest number of messages one facility gets in one run. */
  readonly batchSize?: number;
  /** Tries before a message is marked failed (retry.ts). */
  readonly maxAttempts?: number;
}

/** What a run did at one facility: messages sent, failed for good, and kept for a retry. */
export interface NotificationCounts {
  readonly sent: number;
  readonly failed: number;
  readonly retried: number;
}

/** What the job did at one facility. */
export type FacilityNotificationResult =
  | ({ readonly facilityId: string; readonly ok: true } & NotificationCounts)
  | { readonly facilityId: string; readonly ok: false };

const defaultBatchSize = 100;
/** Sending one message, through the provider, can take a while. */
const messageTimeoutMs = 60_000;

type Outcome = "sent" | "failed" | "retried" | "skipped";

/**
 * Sends the queued messages of one facility, up to `batchSize` of them: the
 * ones queued when the run starts. Each is sent under the facility's scope, so
 * row-level security keeps it to that facility's rows.
 */
export async function sendQueuedNotifications(
  db: Database,
  facilityId: string,
  options: NotificationJobOptions,
): Promise<NotificationCounts> {
  const batchSize = options.batchSize ?? defaultBatchSize;
  const queued = await withFacility(
    db,
    facilityId,
    (tx) =>
      tx.$queryRaw<{ id: string }[]>`
      select id from notification_queue
       where status = 'QUEUED'
       order by created_at, id
       limit ${batchSize}`,
  );

  const counts = { sent: 0, failed: 0, retried: 0 };
  for (const { id } of queued) {
    const outcome = await withFacility(
      db,
      facilityId,
      (tx) => sendOne(db, tx, facilityId, id, options),
      { timeout: messageTimeoutMs },
    );
    if (outcome !== "skipped") counts[outcome] += 1;
  }
  return counts;
}

/**
 * Sends every facility's queued messages, one facility after another. A
 * facility that fails is reported through `onError` (without personal data)
 * and the run carries on with the next.
 */
export async function sendAllQueuedNotifications(
  db: Database,
  options: NotificationJobOptions,
  onError: (facilityId: string, error: unknown) => void,
): Promise<FacilityNotificationResult[]> {
  const results: FacilityNotificationResult[] = [];
  for (const facilityId of await facilityIdsForJobs(db)) {
    try {
      const counts = await sendQueuedNotifications(db, facilityId, options);
      results.push({ facilityId, ok: true, ...counts });
    } catch (error) {
      onError(facilityId, error);
      results.push({ facilityId, ok: false });
    }
  }
  return results;
}

/**
 * Sends one message, if it is still queued once its row is locked (another
 * run may have sent it). The text is made from the stored content and the
 * recipient's language. A failure is recorded on the message: permanent ones
 * (no provider, no address, unreadable content) at once, others after the
 * last try.
 */
async function sendOne(
  db: Database,
  tx: FacilityTransaction,
  facilityId: string,
  id: string,
  options: NotificationJobOptions,
): Promise<Outcome> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    select id from notification_queue
     where id = ${id}::uuid and status = 'QUEUED'
     for update skip locked`;
  if (locked === undefined) return "skipped";

  const row = await tx.notificationQueue.findUniqueOrThrow({
    where: { id },
    select: { personId: true, kind: true, params: true, attempts: true },
  });
  const attempts = row.attempts + 1;
  const maxAttempts = options.maxAttempts ?? maxSendAttempts;

  // A stored notification that can't be read is a permanent failure. A database
  // error below is not: it propagates, the transaction is undone, and the
  // message stays queued for the next run.
  let content: NotificationContent;
  try {
    content = readContent(row.kind, row.params);
  } catch (error) {
    return failFor(tx, id, attempts, describeFailure(error));
  }

  // People are global, so the address and language are read with no facility
  // selected (person and auth_user allow that). The facility's own name and
  // time zone come from the facility's scope.
  const recipient = await db.person.findUnique({
    where: { id: row.personId },
    select: { email: true, authUser: { select: { locale: true } } },
  });
  if (recipient === null) return failFor(tx, id, attempts, "The recipient is not on record.");
  if (recipient.email === null) {
    return failFor(tx, id, attempts, "The recipient has no e-mail address.");
  }
  const facility = await tx.facility.findFirstOrThrow({ select: { name: true, timeZone: true } });

  let message: EmailMessage;
  try {
    message = {
      ...notificationEmail(
        content,
        { email: recipient.email, locale: recipient.authUser?.locale },
        {
          facilityId,
          facilityName: facility.name,
          timeZone: facility.timeZone,
          appUrl: options.appUrl,
        },
      ),
      idempotencyKey: id,
    };
  } catch (error) {
    return failFor(tx, id, attempts, describeFailure(error));
  }

  try {
    await options.sender.send(message);
  } catch (error) {
    // No provider: no later try can succeed, so the message fails now, with the reason.
    if (error instanceof EmailNotConfiguredError) {
      return failFor(tx, id, attempts, describeFailure(error));
    }
    const status = statusAfterFailedTry(attempts, maxAttempts);
    await tx.notificationQueue.update({
      where: { id },
      data: { status, attempts, lastError: describeFailure(error) },
    });
    return status === "FAILED" ? "failed" : "retried";
  }

  await tx.notificationQueue.update({
    where: { id },
    data: { status: "SENT", attempts, sentAt: options.now, lastError: null },
  });
  return "sent";
}

/** Marks a message failed for good, with the reason. */
async function failFor(
  tx: FacilityTransaction,
  id: string,
  attempts: number,
  reason: string,
): Promise<"failed"> {
  await tx.notificationQueue.update({
    where: { id },
    data: { status: "FAILED", attempts, lastError: reason },
  });
  return "failed";
}
