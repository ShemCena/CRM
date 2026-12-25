import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  buildCursorPage,
  decodeCursor,
  encodeCursor,
} from "@/lib/pagination";

describe("cursor pagination", () => {
  it("round-trips Date and ISO string timestamps with id", () => {
    const ts = new Date("2026-06-15T12:30:45.123Z");
    const cursor = encodeCursor({ createdAt: ts, id: "log_01ABC" });
    expect(decodeCursor(cursor)).toEqual({
      createdAt: ts.toISOString(),
      id: "log_01ABC",
    });
  });

  it("rejects malformed, non-canonical, oversized, and invalid-date cursors", () => {
    const badCursors = [
      "",
      "not-json!!!",
      "a".repeat(300),
      Buffer.from(JSON.stringify({ createdAt: "bad-date", id: "1" })).toString("base64url"),
      Buffer.from(JSON.stringify({ createdAt: "2026-01-01T00:00:00.000Z", id: "bad id!" })).toString("base64url"),
      Buffer.from(JSON.stringify(["2026-01-01T00:00:00.000Z", "1"])).toString("base64url"),
      encodeCursor({ createdAt: "2026-01-01T00:00:00.000Z", id: "1" }) + "=",
    ];

    for (const cursor of badCursors) {
      expect(() => decodeCursor(cursor)).toThrow(AppError);
      try {
        decodeCursor(cursor);
      } catch (err) {
        expect((err as AppError).status).toBe(400);
      }
    }
  });

  it("returns nextCursor only when rows exceed limit", () => {
    const rows = [
      { id: "3", createdAt: "2026-01-03T00:00:00.000Z" },
      { id: "2", createdAt: "2026-01-02T00:00:00.000Z" },
      { id: "1", createdAt: "2026-01-01T00:00:00.000Z" },
    ];

    const exact = buildCursorPage(rows, 3, (r) => r);
    expect(exact.items).toHaveLength(3);
    expect(exact.nextCursor).toBeNull();

    const paged = buildCursorPage(rows, 2, (r) => r);
    expect(paged.items.map((r) => r.id)).toEqual(["3", "2"]);
    expect(paged.nextCursor).not.toBeNull();
    expect(decodeCursor(paged.nextCursor!)).toEqual({
      createdAt: "2026-01-02T00:00:00.000Z",
      id: "2",
    });
  });
});
