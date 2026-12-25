import { AppError, badRequest, conflict } from "@/lib/errors";

function collectErrorChain(err: unknown): Array<{ message: string; code: string }> {
  const chain: Array<{ message: string; code: string }> = [];
  let current: unknown = err;
  let depth = 0;

  while (current && typeof current === "object" && depth < 6) {
    const rec = current as Record<string, unknown>;
    const message = typeof rec.message === "string" ? rec.message : "";
    const code =
      typeof rec.code === "string"
        ? rec.code
        : typeof rec.errcode === "number"
          ? String(rec.errcode)
          : "";
    chain.push({ message, code });
    current = rec.cause;
    depth += 1;
  }

  return chain;
}

export function getSqliteErrorMessage(err: unknown): string {
  return collectErrorChain(err)
    .map((entry) => entry.message)
    .filter(Boolean)
    .join("\n");
}

export function getSqliteErrorCode(err: unknown): string | null {
  for (const entry of collectErrorChain(err)) {
    if (entry.code) {
      return entry.code;
    }
  }
  return null;
}

function matchesTarget(text: string, match?: string | RegExp): boolean {
  if (!match) return true;
  if (typeof match === "string") {
    return text.toLowerCase().includes(match.toLowerCase());
  }
  return match.test(text);
}

export function isUniqueConstraintError(
  err: unknown,
  match?: string | RegExp,
): boolean {
  const text = getSqliteErrorMessage(err);
  const code = getSqliteErrorCode(err);
  const isUnique =
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
    code === "23505" ||
    /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(text);
  return isUnique && matchesTarget(text, match);
}

export function isForeignKeyConstraintError(
  err: unknown,
  match?: string | RegExp,
): boolean {
  const text = getSqliteErrorMessage(err);
  const code = getSqliteErrorCode(err);
  const isFk =
    code === "SQLITE_CONSTRAINT_FOREIGNKEY" ||
    code === "23503" ||
    /FOREIGN KEY constraint failed/i.test(text);
  return isFk && matchesTarget(text, match);
}

export function isCheckConstraintError(
  err: unknown,
  match?: string | RegExp,
): boolean {
  const text = getSqliteErrorMessage(err);
  const code = getSqliteErrorCode(err);
  const isCheck =
    code === "SQLITE_CONSTRAINT_CHECK" ||
    code === "23514" ||
    /CHECK constraint failed/i.test(text);
  return isCheck && matchesTarget(text, match);
}

export function isBusyOrLockedError(err: unknown): boolean {
  const text = getSqliteErrorMessage(err);
  const code = getSqliteErrorCode(err);
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_LOCKED" ||
    /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(text)
  );
}

export function mapDbError(
  err: unknown,
  messages?: {
    unique?: string;
    foreignKey?: string;
    check?: string;
  },
): AppError | null {
  if (isUniqueConstraintError(err)) {
    return conflict(
      messages?.unique ?? "A record with this unique value already exists",
      "UNIQUE_CONFLICT",
    );
  }
  if (isForeignKeyConstraintError(err)) {
    return badRequest(
      messages?.foreignKey ?? "Referenced record does not exist or cannot be removed",
      "FOREIGN_KEY_VIOLATION",
    );
  }
  if (isCheckConstraintError(err)) {
    return badRequest(
      messages?.check ?? "Record violates a data integrity constraint",
      "CHECK_VIOLATION",
    );
  }
  return null;
}
