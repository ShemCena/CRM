"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";
import { Inter } from "next/font/google";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("autoapply-theme");
      const pref =
        stored === "light" || stored === "dark" || stored === "system"
          ? stored
          : "system";
      const prefersDark = Boolean(
        window.matchMedia &&
          window.matchMedia("(prefers-color-scheme: dark)").matches,
      );
      const isDark = pref === "dark" || (pref === "system" && prefersDark);
      document.documentElement.classList.toggle("dark", isDark);
    } catch {
      // Ignore storage access restrictions.
    }
  }, []);

  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-canvas font-sans text-text-primary antialiased">
        <main className="flex min-h-screen items-center justify-center p-6">
          <div className="w-full max-w-md rounded-xl border border-border-subtle bg-surface p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-danger-bg text-danger-text">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-base font-semibold tracking-tight text-text-primary">
                  Application error
                </h1>
                <p className="text-xs text-text-secondary">
                  An unexpected error occurred while loading the application.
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

            <div className="mt-5 flex flex-wrap items-center gap-2">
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
      </body>
    </html>
  );
}
