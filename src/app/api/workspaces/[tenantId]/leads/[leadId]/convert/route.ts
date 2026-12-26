import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { convertLeadSchema } from "@/modules/leads/dto";
import {
  convertLead,
  parseIdempotencyKeyHeader,
} from "@/modules/leads/service";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; leadId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId, leadId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:write");

    const idempotencyKey = parseIdempotencyKeyHeader(
      req.headers.get("idempotency-key"),
    );

    let body: unknown = {};
    const rawText = await req.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText);
      } catch {
        throw badRequest("Invalid JSON payload", "INVALID_JSON");
      }
    }

    const input = convertLeadSchema.parse(body);
    const result = await convertLead(
      actor,
      leadId,
      input,
      idempotencyKey,
      correlationId,
      extractRequestAuditMeta(req),
    );

    const headers: Record<string, string> = {
      "Cache-Control": "no-store",
      [CORRELATION_ID_HEADER]: correlationId,
    };
    if (result.replayed) {
      headers["X-Idempotent-Replay"] = "true";
    }

    return NextResponse.json(result.body, {
      status: result.status,
      headers,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
