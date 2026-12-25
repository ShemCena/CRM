import { Database } from "lucide-react";
import type { EnvIssue } from "@/lib/env";

interface DbSetupScreenProps {
  issues: EnvIssue[];
}

export function DbSetupScreen({ issues }: DbSetupScreenProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12 text-text-primary">
      <section
        aria-labelledby="db-setup-heading"
        className="w-full max-w-2xl rounded-xl border border-border-subtle bg-surface p-6 sm:p-8"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-warning-bg text-warning-text">
            <Database className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-medium text-warning-text">
              Development setup required
            </p>
            <h1
              id="db-setup-heading"
              className="text-lg font-semibold tracking-tight text-text-primary"
            >
              Database configuration is incomplete
            </h1>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-text-secondary">
          AutoApply CRM cannot open its Cloudflare D1 / local SQLite database
          yet. Production and test environments fail closed when environment
          variables are invalid; this checklist is shown only in local
          development.
        </p>

        {issues.length > 0 ? (
          <div className="mt-5 rounded-lg border border-border-subtle bg-muted p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              Failing keys
            </h2>
            <ul className="mt-2 space-y-1.5 text-xs text-text-primary">
              {issues.map((issue) => (
                <li key={`${issue.path}:${issue.message}`} className="font-mono">
                  <span className="font-semibold text-warning-text">
                    {issue.path}
                  </span>
                  <span className="text-text-secondary">: {issue.message}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="mt-6 space-y-3">
          <h2 className="text-sm font-semibold text-text-primary">
            Local SQLite & Cloudflare D1 setup (3 steps)
          </h2>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-text-secondary">
            <li>
              Set{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-text-primary">
                DATABASE_URL=file:./.data/local.sqlite
              </code>{" "}
              (and{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-text-primary">
                TEST_DATABASE_URL=file:./.data/test.sqlite
              </code>
              ) in{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-text-primary">
                .env.local
              </code>
              .
            </li>
            <li>
              For production Cloudflare Workers, configure your D1{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-text-primary">
                DB
              </code>{" "}
              binding in{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-text-primary">
                wrangler.jsonc
              </code>
              .
            </li>
            <li>
              Verify your config, apply migrations, and seed local fixtures:
            </li>
          </ol>

          <pre className="overflow-x-auto rounded-lg border border-border-subtle bg-muted p-4 font-mono text-xs leading-relaxed text-text-primary">
            <code>{`npm run doctor\nnpm run db:migrate\nnpm run db:seed`}</code>
          </pre>
        </div>

        <p className="mt-5 text-xs text-text-muted">
          Restart the dev server after updating{" "}
          <code className="font-mono">.env.local</code>. Secret values are never
          displayed on this screen.
        </p>
      </section>
    </main>
  );
}
