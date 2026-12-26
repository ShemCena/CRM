"use client";

import {
  AlertCircle,
  Eye,
  EyeOff,
  History,
  Kanban,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/modules/auth-rbac/auth-client";

const WORKSPACE_HIGHLIGHTS = [
  {
    icon: Kanban,
    title: "Pipeline & Deal Velocity",
    description:
      "Track accounts, contacts, and opportunities across stages with clear close hygiene.",
  },
  {
    icon: ShieldCheck,
    title: "Multi-Tenant Role Security",
    description:
      "Enforced workspace isolation with scoped permissions for Owner, Admin, Rep, and Viewer roles.",
  },
  {
    icon: History,
    title: "Immutable Audit & Activity Trail",
    description:
      "Every stage move, task completion, and workspace change recorded with request traceability.",
  },
] as const;

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setError(null);
    setPending(true);
    try {
      const result = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (result.error) {
        setError("Invalid email or password.");
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setError("Unable to sign in right now. Please try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-canvas px-4 py-8 sm:px-6 lg:px-8">
      <div className="grid w-full max-w-5xl grid-cols-1 items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
        <aside className="hidden lg:flex lg:flex-col lg:justify-between lg:gap-8 lg:pr-2">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-surface px-3 py-1 text-xs font-medium text-text-secondary">
              <span
                className="h-1.5 w-1.5 rounded-full bg-accent-primary"
                aria-hidden="true"
              />
              Revenue Operations Workspace
            </div>

            <div className="space-y-3">
              <h2 className="text-3xl font-semibold tracking-tight text-text-primary leading-tight">
                Pipeline clarity and revenue execution in one workspace.
              </h2>
              <p className="max-w-md text-sm leading-relaxed text-text-secondary">
                Coordinate leads, accounts, contacts, and active deal stages
                inside a structured, invitation-only CRM built for operational
                rigor.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <span className="text-xs font-semibold tracking-wide text-text-primary uppercase">
                Workspace Standards
              </span>
              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                Multi-Tenant
              </span>
            </div>

            <ul className="space-y-3.5">
              {WORKSPACE_HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.title} className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-elevated text-accent-text">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text-primary">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">
                        {item.description}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="flex items-center gap-2 text-xs text-text-muted">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Private workspace · Invitation-only access</span>
          </div>
        </aside>

        <section
          aria-labelledby="login-heading"
          className="aa-panel-enter mx-auto w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-6 shadow-sm sm:p-8"
        >
          <div className="mb-6 flex items-start gap-3.5">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-primary text-accent-foreground"
              aria-hidden="true"
            >
              <svg
                width="18"
                height="18"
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
            <div className="min-w-0">
              <h1
                id="login-heading"
                className="text-xl font-semibold tracking-tight text-text-primary"
              >
                AutoApply CRM
              </h1>
              <p className="mt-0.5 text-sm text-text-secondary">
                Sign in to your workspace
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error ? (
              <div
                role="alert"
                className="aa-banner-enter flex items-start gap-2 rounded-lg border border-border-subtle bg-danger-bg px-3 py-2.5 text-xs font-medium text-danger-text"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-xs font-medium text-text-primary"
              >
                Work email
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
                className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-text-primary"
                >
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setShowForgotHelp((prev) => !prev)}
                  className="cursor-pointer rounded-sm text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas pr-11 pl-3 text-sm text-text-primary placeholder:text-text-muted transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9 md:pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="aa-press-icon absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-text-muted transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:w-9"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {showForgotHelp ? (
                <p
                  role="status"
                  className="rounded-md border border-border-subtle bg-muted px-3 py-2 text-xs leading-relaxed text-text-secondary"
                >
                  Password resets are managed by your workspace administrator.
                  Please contact your admin to issue a reset or re-invite link.
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              disabled={pending || !email.trim() || !password}
            >
              {pending ? "Signing in..." : "Sign in"}
            </Button>
          </form>

          <p className="mt-6 border-t border-border-subtle pt-4 text-center text-xs leading-relaxed text-text-muted">
            Access is by workspace invitation only. Contact your workspace
            administrator if you need an invite.
          </p>
        </section>
      </div>
    </main>
  );
}
