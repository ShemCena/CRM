import {
  isSensitiveAuditKey,
  REDACTED,
  redactStringValue,
} from "@/modules/audit/redactor";

type LogLevel = "debug" | "info" | "warn" | "error";

function sanitizeValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactStringValue(value);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (depth > 5) {
    return "[MAX_DEPTH]";
  }
  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);
  if (value instanceof Error) {
    const code = "code" in value ? value.code : undefined;
    return {
      name: value.name,
      message: redactStringValue(value.message),
      ...(typeof code === "string" ? { code } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveAuditKey(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = sanitizeValue(entry, depth + 1, seen);
    }
  }
  return out;
}

function writeLog(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
): void {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg: redactStringValue(message),
  };
  if (meta) {
    const sanitized = sanitizeValue(meta);
    if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)) {
      Object.assign(payload, sanitized);
    }
  }
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    if (process.env.NODE_ENV !== "production") {
      writeLog("debug", message, meta);
    }
  },
  info(message: string, meta?: Record<string, unknown>): void {
    writeLog("info", message, meta);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    writeLog("warn", message, meta);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    writeLog("error", message, meta);
  },
};
