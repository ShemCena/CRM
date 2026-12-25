import { describe, expect, it } from "vitest";
import {
  formatMoneyCents,
  getCurrencyDecimals,
  isValidMinorUnits,
  MAX_SAFE_MONEY_CENTS,
  normalizeCurrency,
  parseMoneyInputToCents,
} from "@/lib/money";

describe("money minor-unit helpers", () => {
  it("normalizes and validates ISO 4217 currency codes", () => {
    expect(normalizeCurrency(" usd ")).toBe("USD");
    expect(normalizeCurrency("EUR")).toBe("EUR");
    expect(() => normalizeCurrency("US")).toThrow();
    expect(() => normalizeCurrency("1234")).toThrow();
    expect(() => normalizeCurrency("U$D")).toThrow();
  });

  it("detects currency minor-unit decimal places accurately", () => {
    expect(getCurrencyDecimals("USD")).toBe(2);
    expect(getCurrencyDecimals("EUR")).toBe(2);
    expect(getCurrencyDecimals("JPY")).toBe(0);
    expect(getCurrencyDecimals("BHD")).toBe(3);
  });

  it("validates safe non-negative integer minor units", () => {
    expect(isValidMinorUnits(0)).toBe(true);
    expect(isValidMinorUnits(125050)).toBe(true);
    expect(isValidMinorUnits(MAX_SAFE_MONEY_CENTS)).toBe(true);
    expect(isValidMinorUnits(-1)).toBe(false);
    expect(isValidMinorUnits(12.34)).toBe(false);
    expect(isValidMinorUnits(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isValidMinorUnits("100")).toBe(false);
    expect(isValidMinorUnits(NaN)).toBe(false);
  });

  it("parses decimal strings into exact minor units without float drift", () => {
    expect(parseMoneyInputToCents("1,250.50", "USD")).toBe(125050);
    expect(parseMoneyInputToCents("19.99", "USD")).toBe(1999);
    expect(parseMoneyInputToCents("1.10", "USD")).toBe(110);
    expect(parseMoneyInputToCents("0.01", "USD")).toBe(1);
    expect(parseMoneyInputToCents("0", "USD")).toBe(0);
    expect(parseMoneyInputToCents("1500", "JPY")).toBe(1500);
    expect(parseMoneyInputToCents("12.345", "BHD")).toBe(12345);

    expect(() => parseMoneyInputToCents("", "USD")).toThrow();
    expect(() => parseMoneyInputToCents("-10.00", "USD")).toThrow();
    expect(() => parseMoneyInputToCents("10.999", "USD")).toThrow();
    expect(() => parseMoneyInputToCents("10.5", "JPY")).toThrow();
    expect(() => parseMoneyInputToCents("abc", "USD")).toThrow();
    expect(() =>
      parseMoneyInputToCents("999999999999999.99", "USD"),
    ).toThrow();
  });

  it("formats minor units cleanly with Intl.NumberFormat", () => {
    expect(formatMoneyCents(125050, "USD", "en-US")).toBe("$1,250.50");
    expect(formatMoneyCents(0, "USD", "en-US")).toBe("$0.00");
    expect(formatMoneyCents(1500, "JPY", "en-US")).toBe("¥1,500");
    expect(formatMoneyCents(12345, "BHD", "en-US")).toContain("12.345");
    expect(() => formatMoneyCents(-5, "USD")).toThrow();
    expect(() => formatMoneyCents(12.5, "USD")).toThrow();
  });
});
