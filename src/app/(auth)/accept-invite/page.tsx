"use client";

import { AlertCircle, CheckCircle2, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useTheme } from "@/components/shell/theme-provider";
import { Button } from "@/components/ui/button";

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    correlationId?: string;
    fieldErrors?: Record<string, string[]>;
  };
}

function AcceptInviteForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [correlationId, setCorrelationId] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [accepted, setAccepted] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !token) {
      return;
    }

    setError(null);
    setCorrelationId(null);
    setFieldErrors({});
    setPending(true);

    try {
      const payload: {
        token: string;
        name?: string;
        password?: string;
      } = { token };

      const trimmedName = name.trim();
      if (trimmedName.length > 0) {
        payload.name = trimmedName;
      }
      if (password.length > 0) {
        payload.password = password;
      }

      const res = await fetch("/api/invites/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        const nextFieldErrors = body?.error?.fieldErrors ?? {};
        const tokenError = nextFieldErrors.token?.[0];
        const fallbackMessage =
          "This invitation link is invalid, expired, or has already been used.";
        const resolvedError =
          tokenError ??
          (body?.error?.code === "VALIDATION_ERROR"
            ? "Please check your details and try again."
            : body?.error?.message) ??
          fallbackMessage;
        setError(resolvedError);
        setCorrelationId(body?.error?.correlationId ?? null);
        setFieldErrors(nextFieldErrors);
        return;
      }

      setAccepted(true);
    } catch {
      setError("Unable to accept this invitation right now. Please try again.");
    } finally {
      setPending(false);
    }
  };

  if (!token) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          data-testid="invite-missing-token"
          className="rounded-lg border border-border-subtle bg-warning-bg px-3.5 py-3 text-xs text-warning-text"
        >
          No invitation token was found in this link. Check your invite URL or
          request a new invitation from your workspace administrator.
        </div>
        <Link
          href="/login"
          className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-border-subtle bg-surface px-3.5 text-sm font-medium text-text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Go to sign in
        </Link>
      </div>
    );
  }

  if (accepted) {
    return (
      <div className="space-y-4" data-testid="invite-accepted-state">
        <div className="flex items-start gap-3 rounded-lg border border-border-subtle bg-success-bg px-3.5 py-3 text-xs text-success-text">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Invitation accepted</p>
            <p className="mt-0.5 opacity-90">
              Your workspace membership is now active. Sign in to access the
              workspace.
            </p>
          </div>
        </div>
        <Link
          href="/login"
          className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-accent-primary px-3.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Continue to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {error ? (
        <div
          role="alert"
          className="aa-banner-enter flex items-start gap-2 rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium">{error}</p>
            {correlationId ? (
              <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
                Ref: {correlationId}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="invite-name"
          className="block text-xs font-medium text-text-primary"
        >
          Full name <span className="font-normal text-text-muted">(new accounts)</span>
        </label>
        <input
          id="invite-name"
          name="name"
          type="text"
          autoComplete="name"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Jordan Lee"
          className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9"
        />
        {fieldErrors.name?.[0] ? (
          <p className="text-[11px] text-danger-text">{fieldErrors.name[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="invite-password"
          className="block text-xs font-medium text-text-primary"
        >
          Password <span className="font-normal text-text-muted">(new accounts, min 12 chars)</span>
        </label>
        <input
          id="invite-password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Create a strong password"
          className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9"
        />
        {fieldErrors.password?.[0] ? (
          <p className="text-[11px] text-danger-text">{fieldErrors.password[0]}</p>
        ) : null}
        <p className="text-[11px] text-text-muted">
          Leave name and password blank if you already have an AutoApply CRM
          account with the invited email.
        </p>
      </div>

      <Button
        type="submit"
        variant="primary"
        className="w-full"
        disabled={pending}
      >
        {pending ? "Accepting invitation..." : "Accept invitation"}
      </Button>

      <p className="text-center text-[11px] text-text-muted">
        Already a member?{" "}
        <Link
          href="/login"
          className="rounded-sm font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}

export default function AcceptInvitePage() {
  const { resolvedTheme, toggleTheme } = useTheme();

  return (
    <main className="relative flex min-h-screen w-full items-center justify-center bg-canvas px-4 py-12">
      <div className="absolute top-4 right-4">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={toggleTheme}
          aria-label={
            resolvedTheme === "dark"
              ? "Switch to light mode"
              : "Switch to dark mode"
          }
        >
          {resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </div>

      <section
        aria-labelledby="accept-invite-heading"
        className="w-full max-w-sm rounded-xl border border-border-subtle bg-surface p-6 sm:p-7"
      >
        <div className="mb-6 flex flex-col items-start gap-3">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-primary text-accent-foreground"
            aria-hidden="true"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M8 2L13.5 12.5H10.7L8 7.1L5.3 12.5H2.5L8 2Z"
                fill="currentColor"
              />
            </svg>
          </div>
          <div>
            <h1
              id="accept-invite-heading"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Accept invitation
            </h1>
            <p className="mt-0.5 text-xs text-text-secondary">
              Join your team on AutoApply CRM
            </p>
          </div>
        </div>

        <Suspense
          fallback={
            <div className="space-y-3" aria-label="Loading invitation">
              <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
              <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
              <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
            </div>
          }
        >
          <AcceptInviteForm />
        </Suspense>
      </section>
    </main>
  );
}
