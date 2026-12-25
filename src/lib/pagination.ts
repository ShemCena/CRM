import { badRequest } from "@/lib/errors";

export interface CursorPayload {
  createdAt: string;
  id: string;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

const MAX_CURSOR_LENGTH = 256;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function encodeCursor(input: {
  createdAt: Date | string;
  id: string;
}): string {
  const date =
    input.createdAt instanceof Date
      ? input.createdAt
      : new Date(input.createdAt);
  if (Number.isNaN(date.getTime()) || !SAFE_ID_RE.test(input.id)) {
    throw badRequest("Invalid cursor payload", "INVALID_CURSOR");
  }
  const payload: CursorPayload = {
    createdAt: date.toISOString(),
    id: input.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): CursorPayload {
  if (!cursor || cursor.length > MAX_CURSOR_LENGTH) {
    throw badRequest("Malformed cursor", "INVALID_CURSOR");
  }
  let parsed: unknown;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    if (!raw || Buffer.from(raw, "utf8").toString("base64url") !== cursor) {
      throw new Error("Non-canonical base64url");
    }
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest("Malformed cursor", "INVALID_CURSOR");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw badRequest("Malformed cursor", "INVALID_CURSOR");
  }

  const record = parsed as Record<string, unknown>;
  const createdAt = record.createdAt;
  const id = record.id;

  if (
    typeof createdAt !== "string" ||
    typeof id !== "string" ||
    !SAFE_ID_RE.test(id)
  ) {
    throw badRequest("Malformed cursor", "INVALID_CURSOR");
  }

  const timestamp = Date.parse(createdAt);
  if (Number.isNaN(timestamp)) {
    throw badRequest("Malformed cursor", "INVALID_CURSOR");
  }

  return {
    createdAt: new Date(timestamp).toISOString(),
    id,
  };
}

export function buildCursorPage<T>(
  rows: readonly T[],
  limit: number,
  getKey: (row: T) => { createdAt: Date | string; id: string },
): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  const last = hasMore ? items[items.length - 1] : undefined;
  return {
    items,
    nextCursor: last ? encodeCursor(getKey(last)) : null,
  };
}
