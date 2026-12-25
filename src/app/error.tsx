"use client";

import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md rounded-xl border border-border-subtle bg-surface p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-danger-bg text-danger-text">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-text-primary">
              Something went wrong
            </h1>
            <p className="text-xs text-text-secondary">
              The view failed to load. Please retry or return to overview.
            </p>
          </div>
        </div>

        {error.digest ? (
          <div className="mt-4 rounded-lg border border-border-subtle bg-muted px-3 py-2 text-xs text-text-secondary">
            Reference:{" "}
            <span className="font-mono font-medium text-text-primary tabular-nums">
              {error.digest}
            </span>
          </div>
        ) : null}

        <div className="mt-5 flex items-center gap-2">
          <Button type="button" variant="primary" size="sm" onClick={reset}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Try again
          </Button>
          <Link
            href="/"
            className="inline-flex h-8 items-center justify-center rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Go to overview
          </Link>
        </div>
      </div>
    </main>
  );
}
