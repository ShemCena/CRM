import { FileQuestion } from "lucide-react";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <section className="w-full max-w-md rounded-xl border border-border-subtle bg-surface p-6 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-text-secondary">
          <FileQuestion className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="mt-4 text-xs font-semibold tracking-wider text-text-muted uppercase tabular-nums">
          404
        </div>
        <h1 className="mt-1 text-lg font-semibold tracking-tight text-text-primary">
          Page not found
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
          The page you are looking for does not exist or may have been moved.
        </p>
        <div className="mt-5 flex justify-center">
          <Link
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-lg bg-accent-primary px-4 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Back to overview
          </Link>
        </div>
      </section>
    </main>
  );
}
