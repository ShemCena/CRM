"use client";

import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  formatCentsForInput,
  formatDateShort,
  safeFormatMoney,
} from "@/components/crm/crm-api";
import { parseMoneyInputToCents } from "@/lib/money";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";

export type CustomFieldDraft = Record<string, unknown>;

interface CurrencyFieldDraft {
  amount: string;
  currency: string;
}

function isCurrencyStoredValue(
  value: unknown,
): value is { amountCents: number; currency: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { amountCents?: unknown }).amountCents === "number" &&
    typeof (value as { currency?: unknown }).currency === "string"
  );
}

function isCurrencyDraftValue(value: unknown): value is CurrencyFieldDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { amount?: unknown }).amount === "string" &&
    typeof (value as { currency?: unknown }).currency === "string"
  );
}

export function buildInitialCustomFieldsDraft(
  definitions: readonly CustomFieldDefinitionDto[],
  existing: Record<string, unknown> = {},
  defaultCurrency = "USD",
): CustomFieldDraft {
  const draft: CustomFieldDraft = {};
  for (const def of definitions) {
    const raw =
      existing[def.fieldKey] !== undefined
        ? existing[def.fieldKey]
        : def.defaultValue;

    switch (def.fieldType) {
      case "currency": {
        if (isCurrencyStoredValue(raw)) {
          draft[def.fieldKey] = {
            amount: formatCentsForInput(raw.amountCents, raw.currency),
            currency: raw.currency,
          } satisfies CurrencyFieldDraft;
        } else {
          draft[def.fieldKey] = {
            amount: "",
            currency: defaultCurrency,
          } satisfies CurrencyFieldDraft;
        }
        break;
      }
      case "boolean":
        draft[def.fieldKey] = typeof raw === "boolean" ? raw : false;
        break;
      case "multiselect":
        draft[def.fieldKey] = Array.isArray(raw)
          ? raw.filter((v): v is string => typeof v === "string")
          : [];
        break;
      case "number":
        draft[def.fieldKey] =
          typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "";
        break;
      case "text":
      case "url":
      case "date":
      case "select":
        draft[def.fieldKey] = typeof raw === "string" ? raw : "";
        break;
    }
  }
  return draft;
}

export function prepareCustomFieldsPayload(
  definitions: readonly CustomFieldDefinitionDto[],
  draft: CustomFieldDraft,
  mode: "create" | "update",
  defaultCurrency = "USD",
): { payload: Record<string, unknown>; errors: Record<string, string> } {
  const payload: Record<string, unknown> = {};
  const errors: Record<string, string> = {};

  for (const def of definitions) {
    const value = draft[def.fieldKey];

    switch (def.fieldType) {
      case "text":
      case "url":
      case "date":
      case "select": {
        const str = typeof value === "string" ? value.trim() : "";
        if (!str) {
          if (def.isRequired && mode === "create") {
            errors[def.fieldKey] = `${def.label} is required`;
          } else if (mode === "update") {
            payload[def.fieldKey] = null;
          }
        } else {
          payload[def.fieldKey] = str;
        }
        break;
      }
      case "number": {
        const str = typeof value === "string" ? value.trim() : "";
        if (!str) {
          if (def.isRequired && mode === "create") {
            errors[def.fieldKey] = `${def.label} is required`;
          } else if (mode === "update") {
            payload[def.fieldKey] = null;
          }
        } else {
          const parsed = Number(str);
          if (!Number.isFinite(parsed)) {
            errors[def.fieldKey] = `${def.label} must be a valid number`;
          } else {
            payload[def.fieldKey] = parsed;
          }
        }
        break;
      }
      case "currency": {
        const currencyDraft = isCurrencyDraftValue(value)
          ? value
          : { amount: "", currency: defaultCurrency };
        const str = currencyDraft.amount.trim();
        const currency =
          currencyDraft.currency.trim().toUpperCase() || defaultCurrency;
        if (!str) {
          if (def.isRequired && mode === "create") {
            errors[def.fieldKey] = `${def.label} is required`;
          } else if (mode === "update") {
            payload[def.fieldKey] = null;
          }
        } else {
          try {
            const amountCents = parseMoneyInputToCents(str, currency);
            payload[def.fieldKey] = { amountCents, currency };
          } catch (err) {
            errors[def.fieldKey] =
              err instanceof Error ? err.message : `Invalid ${def.label}`;
          }
        }
        break;
      }
      case "boolean": {
        if (typeof value === "boolean") {
          payload[def.fieldKey] = value;
        } else if (mode === "create") {
          payload[def.fieldKey] = false;
        }
        break;
      }
      case "multiselect": {
        const selected = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === "string")
          : [];
        if (selected.length === 0 && mode === "update") {
          payload[def.fieldKey] = [];
        } else if (selected.length > 0) {
          payload[def.fieldKey] = selected;
        } else if (def.isRequired && mode === "create") {
          errors[def.fieldKey] = `${def.label} is required`;
        }
        break;
      }
    }
  }

  return { payload, errors };
}

const INPUT_CLASS =
  "block min-h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:min-h-9 sm:text-xs";

const COMPACT_INPUT_CLASS =
  "block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:h-8 sm:text-xs";

function isInherentFullWidthField(def: CustomFieldDefinitionDto): boolean {
  return def.fieldType === "multiselect" || def.fieldType === "currency";
}

function shouldSpanTwoCols(
  definitions: readonly CustomFieldDefinitionDto[],
  index: number,
): boolean {
  const def = definitions[index];
  if (!def) return false;
  if (isInherentFullWidthField(def)) return true;

  let runStart = index;
  while (runStart > 0 && !isInherentFullWidthField(definitions[runStart - 1]!)) {
    runStart -= 1;
  }

  let runEnd = index;
  while (
    runEnd < definitions.length - 1 &&
    !isInherentFullWidthField(definitions[runEnd + 1]!)
  ) {
    runEnd += 1;
  }

  const runLength = runEnd - runStart + 1;
  return index === runEnd && runLength % 2 === 1;
}

export interface CustomFieldsFormProps {
  definitions: readonly CustomFieldDefinitionDto[];
  draft: CustomFieldDraft;
  onChange: (next: CustomFieldDraft) => void;
  defaultCurrency?: string;
  disabled?: boolean;
  fieldErrors?: Record<string, string | string[] | undefined>;
  idPrefix?: string;
  compact?: boolean;
}

export function CustomFieldsForm({
  definitions,
  draft,
  onChange,
  defaultCurrency = "USD",
  disabled = false,
  fieldErrors = {},
  idPrefix = "cf",
  compact = false,
}: CustomFieldsFormProps) {
  if (definitions.length === 0) {
    return null;
  }

  const inputClass = compact ? COMPACT_INPUT_CLASS : INPUT_CLASS;

  const updateKey = (key: string, value: unknown) => {
    onChange({ ...draft, [key]: value });
  };

  const getErrorText = (key: string): string | null => {
    const raw = fieldErrors[key] ?? fieldErrors[`customFields.${key}`];
    if (!raw) return null;
    return Array.isArray(raw) ? (raw[0] ?? null) : raw;
  };

  return (
    <div
      className={
        compact
          ? "space-y-2 border-t border-border-subtle pt-2.5"
          : "space-y-3 border-t border-border-subtle pt-4"
      }
    >
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
        Custom Fields
      </div>
      <div
        className={
          compact
            ? "grid gap-x-3 gap-y-2 sm:grid-cols-2"
            : "grid gap-3 sm:grid-cols-2"
        }
      >
        {definitions.map((def, index) => {
          const inputId = `${idPrefix}-${def.fieldKey}`;
          const errorText = getErrorText(def.fieldKey);
          const value = draft[def.fieldKey];
          const spanTwoCols = shouldSpanTwoCols(definitions, index);

          return (
            <div
              key={def.id}
              className={`${compact ? "space-y-1" : "space-y-1.5"}${spanTwoCols ? " sm:col-span-2" : ""}`}
            >
              {def.fieldType === "boolean" ? (
                <label
                  htmlFor={inputId}
                  className={
                    compact
                      ? "flex h-9 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border-subtle bg-canvas px-2.5 sm:h-8"
                      : "flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border-subtle bg-canvas px-3 sm:min-h-9"
                  }
                >
                  <span className="text-xs font-medium text-text-primary">
                    {def.label}
                    {def.isRequired ? (
                      <span className="ml-0.5 text-danger-text">*</span>
                    ) : null}
                  </span>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={Boolean(value)}
                    disabled={disabled}
                    onChange={(event) =>
                      updateKey(def.fieldKey, event.target.checked)
                    }
                    className="h-4 w-4 shrink-0 accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </label>
              ) : (
                <>
                  <label
                    htmlFor={inputId}
                    className="block text-xs font-medium text-text-primary"
                  >
                    {def.label}
                    {def.isRequired ? (
                      <span className="ml-0.5 text-danger-text">*</span>
                    ) : null}
                  </label>

                  {def.fieldType === "text" ? (
                    <input
                      id={inputId}
                      type="text"
                      disabled={disabled}
                      value={typeof value === "string" ? value : ""}
                      onChange={(event) =>
                        updateKey(def.fieldKey, event.target.value)
                      }
                      className={inputClass}
                    />
                  ) : null}

                  {def.fieldType === "url" ? (
                    <input
                      id={inputId}
                      type="url"
                      placeholder="https://"
                      disabled={disabled}
                      value={typeof value === "string" ? value : ""}
                      onChange={(event) =>
                        updateKey(def.fieldKey, event.target.value)
                      }
                      className={inputClass}
                    />
                  ) : null}

                  {def.fieldType === "number" ? (
                    <input
                      id={inputId}
                      type="number"
                      step="any"
                      disabled={disabled}
                      value={typeof value === "string" ? value : ""}
                      onChange={(event) =>
                        updateKey(def.fieldKey, event.target.value)
                      }
                      className={`${inputClass} tabular-nums`}
                    />
                  ) : null}

                  {def.fieldType === "date" ? (
                    <input
                      id={inputId}
                      type="date"
                      disabled={disabled}
                      value={typeof value === "string" ? value : ""}
                      onChange={(event) =>
                        updateKey(def.fieldKey, event.target.value)
                      }
                      className={`${inputClass} tabular-nums`}
                    />
                  ) : null}

                  {def.fieldType === "currency" ? (
                    (() => {
                      const current: CurrencyFieldDraft = isCurrencyDraftValue(
                        value,
                      )
                        ? value
                        : { amount: "", currency: defaultCurrency };
                      return (
                        <div className="flex gap-2">
                          <input
                            id={inputId}
                            type="text"
                            inputMode="decimal"
                            placeholder="0.00"
                            disabled={disabled}
                            value={current.amount}
                            onChange={(event) =>
                              updateKey(def.fieldKey, {
                                ...current,
                                amount: event.target.value,
                              })
                            }
                            className={`${inputClass} flex-1 tabular-nums`}
                          />
                          <input
                            aria-label={`${def.label} currency`}
                            type="text"
                            maxLength={3}
                            disabled={disabled}
                            value={current.currency}
                            onChange={(event) =>
                              updateKey(def.fieldKey, {
                                ...current,
                                currency: event.target.value.toUpperCase(),
                              })
                            }
                            className={`${inputClass} w-20 font-mono uppercase tabular-nums`}
                          />
                        </div>
                      );
                    })()
                  ) : null}

                  {def.fieldType === "select" ? (
                    <select
                      id={inputId}
                      disabled={disabled}
                      value={typeof value === "string" ? value : ""}
                      onChange={(event) =>
                        updateKey(def.fieldKey, event.target.value)
                      }
                      className={inputClass}
                    >
                      <option value="">Not set</option>
                      {def.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {def.fieldType === "multiselect" ? (
                    <div
                      className={
                        compact
                          ? "flex flex-wrap gap-1.5 rounded-lg border border-border-subtle bg-canvas p-1.5"
                          : "flex flex-wrap gap-1.5 rounded-lg border border-border-subtle bg-canvas p-2"
                      }
                    >
                      {def.options.map((opt) => {
                        const selected = Array.isArray(value)
                          ? value.filter((v): v is string => typeof v === "string")
                          : [];
                        const active = selected.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => {
                              const next = active
                                ? selected.filter((v) => v !== opt.value)
                                : [...selected, opt.value];
                              updateKey(def.fieldKey, next);
                            }}
                            className={
                              active
                                ? `aa-chip ${compact ? "min-h-7" : "min-h-8"} cursor-pointer rounded-md border border-accent-primary bg-accent-subtle px-2.5 text-xs font-medium text-accent-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50`
                                : `aa-chip ${compact ? "min-h-7" : "min-h-8"} cursor-pointer rounded-md border border-border-subtle bg-surface px-2.5 text-xs font-medium text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50`
                            }
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </>
              )}

              {def.description ? (
                <p className="text-[11px] text-text-muted">{def.description}</p>
              ) : null}
              {errorText ? (
                <p className="text-[11px] text-danger-text">{errorText}</p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CustomFieldsReadonly({
  definitions,
  values,
}: {
  definitions: readonly CustomFieldDefinitionDto[];
  values: Record<string, unknown>;
}) {
  if (definitions.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2 border-t border-border-subtle pt-4">
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
        Custom Fields
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3 text-xs">
        {definitions.map((def) => {
          const raw = values[def.fieldKey];
          return (
            <div key={def.id} className="min-w-0">
              <dt className="truncate text-[11px] text-text-muted">
                {def.label}
              </dt>
              <dd className="mt-0.5 break-words font-medium text-text-primary">
                {renderReadonlyValue(def, raw)}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function renderReadonlyValue(def: CustomFieldDefinitionDto, raw: unknown) {
  if (raw === undefined || raw === null || raw === "") {
    return <span className="text-text-muted">—</span>;
  }
  switch (def.fieldType) {
    case "boolean":
      return <Badge variant={raw ? "success" : "neutral"}>{raw ? "Yes" : "No"}</Badge>;
    case "currency":
      if (isCurrencyStoredValue(raw)) {
        return (
          <span className="tabular-nums">
            {safeFormatMoney(raw.amountCents, raw.currency)}
          </span>
        );
      }
      return String(raw);
    case "date":
      return <span className="tabular-nums">{formatDateShort(String(raw))}</span>;
    case "number":
      return <span className="tabular-nums">{String(raw)}</span>;
    case "select": {
      const match = def.options.find((o) => o.value === raw);
      return match ? match.label : String(raw);
    }
    case "multiselect": {
      if (!Array.isArray(raw) || raw.length === 0) {
        return <span className="text-text-muted">—</span>;
      }
      return (
        <div className="flex flex-wrap gap-1">
          {raw.map((entry) => {
            const label =
              def.options.find((o) => o.value === entry)?.label ?? String(entry);
            return (
              <Badge key={String(entry)} variant="neutral">
                {label}
              </Badge>
            );
          })}
        </div>
      );
    }
    case "url": {
      const href = String(raw);
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-accent-text hover:underline"
        >
          <span className="truncate">{href}</span>
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
      );
    }
    default:
      return String(raw);
  }
}
