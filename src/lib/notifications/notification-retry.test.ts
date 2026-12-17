import { describe, expect, it } from "vitest";

import {
  describeFailure,
  maxLastErrorLength,
  maxSendAttempts,
  statusAfterFailedTry,
} from "./notification-retry";

describe("what a failed try leaves a message as", () => {
  it("keeps it queued while tries remain", () => {
    expect(statusAfterFailedTry(1)).toBe("QUEUED");
    expect(statusAfterFailedTry(maxSendAttempts - 1)).toBe("QUEUED");
  });

  it("marks it failed on the last try", () => {
    expect(maxSendAttempts).toBe(5);
    expect(statusAfterFailedTry(maxSendAttempts)).toBe("FAILED");
    expect(statusAfterFailedTry(maxSendAttempts + 1)).toBe("FAILED");
  });

  it("uses the limit it is given", () => {
    expect(statusAfterFailedTry(2, 3)).toBe("QUEUED");
    expect(statusAfterFailedTry(3, 3)).toBe("FAILED");
  });
});

describe("the last error kept with a message", () => {
  it("names the kind of error and its message", () => {
    expect(describeFailure(new Error("provider is down"))).toBe("Error: provider is down");
  });

  it("gives a fixed text for anything that isn't an error", () => {
    expect(describeFailure("boom")).toBe("The message could not be sent.");
  });

  it("cuts a long message to the stored length", () => {
    const text = describeFailure(new Error("x".repeat(1000)));
    expect(text.length).toBe(maxLastErrorLength);
    expect(text.endsWith("…")).toBe(true);
  });
});
