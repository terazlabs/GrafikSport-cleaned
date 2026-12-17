import { describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";

import { FacilityScopeError, withFacility } from "./facility-scope";

const facilityId = "0b9f5c3e-8a41-4d2b-9c6e-2f7a1d3b4c5e";

/** Records what the helper asks of Prisma, without a database. */
function recordingClient() {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push(`execute:${strings.join("?")}:${values.map(String).join(",")}`);
      return Promise.resolve(1);
    }),
  };
  const $transaction = vi.fn((fn: (t: typeof tx) => Promise<unknown>, options: unknown) => {
    calls.push(`transaction:${JSON.stringify(options)}`);
    return fn(tx);
  });
  const client = { $transaction } as unknown as Pick<PrismaClient, "$transaction">;
  return { client, calls, $transaction, tx };
}

describe("withFacility", () => {
  it("selects the facility inside the transaction before running the work", async () => {
    const { client, calls, tx } = recordingClient();

    const result = await withFacility(client, facilityId, (t) => {
      calls.push("work");
      expect(t).toBe(tx);
      return Promise.resolve("done");
    });

    expect(result).toBe("done");
    expect(calls).toEqual([
      "transaction:{}",
      `execute:select set_config('app.facility_id', ?, true):${facilityId}`,
      "work",
    ]);
  });

  it("passes the transaction options on to Prisma", async () => {
    const { client, $transaction } = recordingClient();

    await withFacility(client, facilityId, () => Promise.resolve(), {
      isolationLevel: "Serializable",
      timeout: 1_000,
    });

    expect($transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
      timeout: 1_000,
    });
  });

  it.each([
    ["no facility (empty)", ""],
    ["no facility (undefined)", undefined],
    ["no facility (null)", null],
  ])("refuses %s before opening a transaction", async (_case, missing) => {
    const { client, $transaction } = recordingClient();
    const work = vi.fn(() => Promise.resolve());

    await expect(withFacility(client, missing as unknown as string, work)).rejects.toThrow(
      new FacilityScopeError("No facility selected: facility data needs exactly one facility."),
    );
    expect($transaction).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it.each([
    "not-a-facility",
    "0b9f5c3e-8a41-4d2b-9c6e-2f7a1d3b4c5",
    `${facilityId}' or true --`,
    `${facilityId},0b9f5c3e-8a41-4d2b-9c6e-2f7a1d3b4c5f`,
  ])("refuses an invalid facility id (%s) before opening a transaction", async (invalid) => {
    const { client, $transaction } = recordingClient();

    await expect(withFacility(client, invalid, () => Promise.resolve())).rejects.toBeInstanceOf(
      FacilityScopeError,
    );
    expect($transaction).not.toHaveBeenCalled();
  });

  it("passes on an error from the work", async () => {
    const { client } = recordingClient();

    await expect(
      withFacility(client, facilityId, () => Promise.reject(new Error("rule broken"))),
    ).rejects.toThrow("rule broken");
  });
});
