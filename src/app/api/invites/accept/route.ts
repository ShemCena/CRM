import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { sha256Hex } from "@/lib/crypto";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import { getAuth } from "@/modules/auth-rbac/auth";
import { acceptInviteSchema } from "@/modules/workspaces/dto";
import { acceptWorkspaceInvite } from "@/modules/workspaces/service";

const RATE_WINDOW_MS = 60_000;
const IP_MAX_ATTEMPTS = 15;
const TOKEN_MAX_ATTEMPTS = 5;
const MAX_BUCKETS = 10_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function consumeRateLimit(
  key: string,
  max: number,
  now = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  if (rateBuckets.size > MAX_BUCKETS) {
    for (const [entryKey, entry] of rateBuckets) {
      if (now >= entry.resetAt) {
        rateBuckets.delete(entryKey);
      }
    }
    if (rateBuckets.size > MAX_BUCKETS) {
      const overflow = rateBuckets.size - MAX_BUCKETS;
      let removed = 0;
      for (const entryKey of rateBuckets.keys()) {
        rateBuckets.delete(entryKey);
        if (++removed >= overflow) break;
      }
    }
  }

  const current = rateBuckets.get(key);
  if (!current || now >= current.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (current.count >= max) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function rateLimitedResponse(
  correlationId: string,
  retryAfterSec: number,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
        correlationId,
      },
    },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(retryAfterSec),
        [CORRELATION_ID_HEADER]: correlationId,
      },
    },
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const auditMeta = extractRequestAuditMeta(req);
    const ipKey = `ip:${sha256Hex(auditMeta.ip ?? "unknown")}`;
    const ipLimit = consumeRateLimit(ipKey, IP_MAX_ATTEMPTS);
    if (!ipLimit.allowed) {
      return rateLimitedResponse(correlationId, ipLimit.retryAfterSec);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = acceptInviteSchema.parse(body);
    const tokenLimit = consumeRateLimit(
      `tok:${sha256Hex(input.token)}`,
      TOKEN_MAX_ATTEMPTS,
    );
    if (!tokenLimit.allowed) {
      return rateLimitedResponse(correlationId, tokenLimit.retryAfterSec);
    }

    const sessionResult = await getAuth().api.getSession({
      headers: req.headers,
    });
    const authenticatedUser = sessionResult?.user
      ? { id: sessionResult.user.id, email: sessionResult.user.email }
      : null;

    const data = await acceptWorkspaceInvite(
      input,
      correlationId,
      auditMeta,
      undefined,
      authenticatedUser,
    );
    return NextResponse.json(
      { data, correlationId },
      {
        headers: {
          "Cache-Control": "no-store",
          [CORRELATION_ID_HEADER]: correlationId,
        },
      },
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
