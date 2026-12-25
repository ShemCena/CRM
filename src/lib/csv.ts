import { badRequest } from "@/lib/errors";

const FORMULA_PREFIX_RE = /^(?:[=+\-@\t\r]|[\t\r ]+[=+\-@])/;
const NEEDS_QUOTING_RE = /[",\r\n]/;

export const DEFAULT_MAX_CSV_BYTES = 512 * 1024;
export const DEFAULT_MAX_CSV_ROWS = 500;

function cellToString(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) by prefixing a single
 * quote before leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = cellToString(value);
  if (raw.length === 0) {
    return "";
  }
  if (FORMULA_PREFIX_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Formats a single CSV cell per RFC 4180 after formula sanitization.
 */
export function formatCsvCell(value: unknown): string {
  const safe = sanitizeCsvCell(value);
  const needsQuotes =
    NEEDS_QUOTING_RE.test(safe) ||
    safe.startsWith(" ") ||
    safe.endsWith(" ");
  if (!needsQuotes) {
    return safe;
  }
  return `"${safe.replace(/"/g, '""')}"`;
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
): string {
  const lines: string[] = [headers.map((h) => formatCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => formatCsvCell(cell)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export interface ParseCsvOptions {
  maxBytes?: number;
  maxRows?: number;
}

export interface ParsedCsvResult {
  headers: string[];
  rows: string[][];
}

/**
 * Pure TypeScript RFC 4180 CSV parser supporting quoted fields, embedded
 * commas/newlines, escaped double-quotes (`""`), and UTF-8 BOM stripping.
 */
export function parseCsv(
  csvText: string,
  options: ParseCsvOptions = {},
): ParsedCsvResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_CSV_BYTES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_CSV_ROWS;

  if (Buffer.byteLength(csvText, "utf8") > maxBytes) {
    throw badRequest(
      `CSV payload exceeds maximum allowed size of ${maxBytes} bytes`,
      "CSV_TOO_LARGE",
    );
  }

  const input = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  if (input.trim().length === 0) {
    throw badRequest("CSV file is empty", "CSV_EMPTY");
  }

  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
      fieldStarted = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      const isBlankSingleCell =
        currentRow.length === 1 && currentRow[0]!.trim() === "";
      if (!isBlankSingleCell) {
        records.push(currentRow);
        if (records.length - 1 > maxRows) {
          throw badRequest(
            `CSV exceeds maximum of ${maxRows} data rows`,
            "CSV_TOO_MANY_ROWS",
          );
        }
      }
      currentRow = [];
      currentField = "";
      fieldStarted = false;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw badRequest("Malformed CSV: unterminated quoted field", "CSV_MALFORMED");
  }

  if (fieldStarted || currentRow.length > 0) {
    currentRow.push(currentField);
    const isBlankSingleCell =
      currentRow.length === 1 && currentRow[0]!.trim() === "";
    if (!isBlankSingleCell) {
      records.push(currentRow);
      if (records.length - 1 > maxRows) {
        throw badRequest(
          `CSV exceeds maximum of ${maxRows} data rows`,
          "CSV_TOO_MANY_ROWS",
        );
      }
    }
  }

  if (records.length === 0) {
    throw badRequest("CSV file has no header row", "CSV_EMPTY");
  }

  const headers = records[0]!.map((h) => h.trim());
  const rows = records.slice(1);
  return { headers, rows };
}
