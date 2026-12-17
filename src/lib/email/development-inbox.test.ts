import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DevelopmentInbox, readDevelopmentInbox } from "./development-inbox";

describe("DevelopmentInbox", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dev-inbox-"));
    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it("keeps each message, in the order sent, for reading back", async () => {
    const times = [new Date("2026-11-29T10:00:00Z"), new Date("2026-11-29T10:00:01Z")];
    const inbox = new DevelopmentInbox(
      join(directory, "inbox"),
      () => times.shift() ?? new Date(0),
    );

    await inbox.send({ to: "a@example.test", subject: "First", text: "One" });
    await inbox.send({ to: "b@example.test", subject: "Second", text: "Two" });

    expect(await readDevelopmentInbox(join(directory, "inbox"))).toEqual([
      { to: "a@example.test", subject: "First", text: "One", sentAt: "2026-11-29T10:00:00.000Z" },
      { to: "b@example.test", subject: "Second", text: "Two", sentAt: "2026-11-29T10:00:01.000Z" },
    ]);
  });

  it("reads an inbox that doesn't exist yet as empty", async () => {
    expect(await readDevelopmentInbox(join(directory, "missing"))).toEqual([]);
  });

  it("reads only finished messages, and leaves no half-written file behind", async () => {
    const folder = join(directory, "inbox");
    await mkdir(folder);
    // A message still being written, under its temporary name.
    await writeFile(join(folder, "0-unfinished.partial"), '{"to": "half-');
    const inbox = new DevelopmentInbox(folder, () => new Date("2026-11-29T10:00:00Z"));

    await inbox.send({ to: "a@example.test", subject: "Whole", text: "Done" });

    expect(await readDevelopmentInbox(folder)).toEqual([
      { to: "a@example.test", subject: "Whole", text: "Done", sentAt: "2026-11-29T10:00:00.000Z" },
    ]);
    expect((await readdir(folder)).filter((name) => name.endsWith(".partial"))).toEqual([
      "0-unfinished.partial",
    ]);
  });
});
