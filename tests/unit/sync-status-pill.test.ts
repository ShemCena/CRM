import { describe, expect, it } from "vitest";
import { normalizeSyncState } from "@/components/fintech/sync-status-pill";

describe("normalizeSyncState", () => {
  it("normalizes lowercase canonical states from the API", () => {
    expect(normalizeSyncState("connected")).toBe("Connected");
    expect(normalizeSyncState("syncing")).toBe("Syncing");
    expect(normalizeSyncState("synced")).toBe("Synced");
    expect(normalizeSyncState("delayed")).toBe("Delayed");
    expect(normalizeSyncState("failed")).toBe("Failed");
    expect(normalizeSyncState("disconnected")).toBe("Disconnected");
  });

  it("normalizes TitleCase and mixed-case states safely", () => {
    expect(normalizeSyncState("Failed")).toBe("Failed");
    expect(normalizeSyncState("SYNCED")).toBe("Synced");
    expect(normalizeSyncState("  delayed  ")).toBe("Delayed");
  });

  it("falls back to Disconnected for unknown, empty, or nullish values", () => {
    expect(normalizeSyncState("unknown_state")).toBe("Disconnected");
    expect(normalizeSyncState("")).toBe("Disconnected");
    expect(normalizeSyncState(null)).toBe("Disconnected");
    expect(normalizeSyncState(undefined)).toBe("Disconnected");
  });
});
