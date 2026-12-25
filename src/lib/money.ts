export const MAX_SAFE_MONEY_CENTS = Number.MAX_SAFE_INTEGER;
export const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

export function normalizeCurrency(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!CURRENCY_CODE_RE.test(normalized)) {
    throw new Error(`Invalid ISO 4217 currency code: ${code}`);
  }
  return normalized;
}

export function isValidMinorUnits(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_SAFE_MONEY_CENTS
  );
}

const decimalsCache = new Map<string, number>();

export function getCurrencyDecimals(currency: string): number {
  const code = normalizeCurrency(currency);
  const cached = decimalsCache.get(code);
  if (cached !== undefined) {
    return cached;
  }
  const decimals =
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  decimalsCache.set(code, decimals);
  return decimals;
}

/**
 * Parses a decimal string (e.g. "1,250.50") into exact non-negative integer
 * minor units without IEEE 754 floating-point multiplication drift.
 */
export function parseMoneyInputToCents(
  input: string,
  currency = "USD",
): number {
  const code = normalizeCurrency(currency);
  const decimals = getCurrencyDecimals(code);
  const cleaned = input.trim().replace(/,/g, "");

  if (!cleaned) {
    throw new Error("Amount is required");
  }
  if (cleaned.startsWith("-")) {
    throw new Error("Amount must be non-negative");
  }
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid monetary amount: ${input}`);
  }

  const [wholePart = "0", fracPart = ""] = cleaned.split(".");
  if (fracPart.length > decimals) {
    throw new Error(
      `${code} supports at most ${decimals} decimal place${decimals === 1 ? "" : "s"}`,
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, "0");
  const combined = BigInt(wholePart) * 10n ** BigInt(decimals) + BigInt(paddedFrac || "0");
  if (combined > BigInt(MAX_SAFE_MONEY_CENTS)) {
    throw new Error("Amount exceeds safe integer minor-unit limit");
  }

  return Number(combined);
}

export function formatMoneyCents(
  cents: number,
  currency = "USD",
  locale = "en-US",
): string {
  if (!isValidMinorUnits(cents)) {
    throw new Error(`Invalid minor-unit amount: ${String(cents)}`);
  }
  const code = normalizeCurrency(currency);
  const decimals = getCurrencyDecimals(code);
  const major = cents / 10 ** decimals;

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: code,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(major);
}
