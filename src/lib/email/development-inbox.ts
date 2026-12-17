import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { EmailMessage, EmailSender } from "./email-sender";

/** A message as the development inbox stores it. */
export interface StoredEmail extends EmailMessage {
  /** When it was "sent", as an ISO 8601 timestamp. */
  readonly sentAt: string;
}

export class DevelopmentInbox implements EmailSender {
  constructor(
    readonly directory: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const sentAt = this.now();
    const stored: StoredEmail = { ...message, sentAt: sentAt.toISOString() };
    await mkdir(this.directory, { recursive: true });
    // The timestamp first, so file names sort in the order messages were sent.
    const name = `${String(sentAt.getTime())}-${randomUUID()}`;
    // Written under another name, then renamed: a reader never sees a message
    // half-written (the end-to-end tests read this folder while the app runs).
    const partial = join(this.directory, `${name}.partial`);
    const file = join(this.directory, `${name}.json`);
    await writeFile(partial, `${JSON.stringify(stored, null, 2)}\n`, "utf8");
    await rename(partial, file);
    console.info(`Development inbox: "${message.subject}" to ${message.to} → ${file}`);
  }
}

/** Every message in a development inbox folder, oldest first; none if it doesn't exist. */
export async function readDevelopmentInbox(directory: string): Promise<StoredEmail[]> {
  let files: string[];
  try {
    files = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    if (isMissingDirectory(error)) return [];
    throw error;
  }
  return Promise.all(
    files.map(
      async (name) => JSON.parse(await readFile(join(directory, name), "utf8")) as StoredEmail,
    ),
  );
}

function isMissingDirectory(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
