import { AppError, forbidden } from "@/lib/errors";
import { getEnv } from "@/lib/env";

export interface MutationGuardOptions {
  requireJsonContentType?: boolean;
}

function parseOrigin(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") {
    return null;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
 * Enforces CSRF, Origin/Referer, Fetch Metadata, and Content-Type invariants
 * on all cookie-authenticated mutating API handlers.
 */
export function assertValidMutationRequest(
  req: { headers: Pick<Headers, "get"> },
  options: MutationGuardOptions = {},
): void {
  const { requireJsonContentType = true } = options;

  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    throw forbidden("Cross-site state-changing requests are forbidden", "CSRF_FORBIDDEN");
  }

  const expectedOrigin = new URL(getEnv().BETTER_AUTH_URL).origin;
  const originHeader = req.headers.get("origin");
  const refererHeader = req.headers.get("referer");
  const secFetchMode = req.headers.get("sec-fetch-mode")?.trim();

  if (originHeader !== null) {
    const parsedOrigin = parseOrigin(originHeader);
    if (!parsedOrigin || parsedOrigin !== expectedOrigin) {
      throw forbidden("Invalid request origin", "CSRF_FORBIDDEN");
    }
  } else if (refererHeader !== null) {
    const parsedRefererOrigin = parseOrigin(refererHeader);
    if (!parsedRefererOrigin || parsedRefererOrigin !== expectedOrigin) {
      throw forbidden("Invalid request referer", "CSRF_FORBIDDEN");
    }
  } else if (secFetchMode) {
    throw forbidden(
      "Browser state-changing requests must include an Origin or Referer header",
      "CSRF_FORBIDDEN",
    );
  }

  if (requireJsonContentType) {
    const contentType = req.headers.get("content-type")?.trim().toLowerCase() ?? "";
    const mediaType = contentType.split(";")[0]?.trim() ?? "";
    if (mediaType !== "application/json") {
      throw new AppError(
        "UNSUPPORTED_MEDIA_TYPE",
        "Content-Type must be application/json",
        415,
      );
    }
  }
}
