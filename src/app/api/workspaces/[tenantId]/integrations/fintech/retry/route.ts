import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getLocalSqliteClient } from "@/db";
import { getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { requirePermission, requireTenantAccess } from "@/modules/auth-rbac/guards";
import { retryWebhookDeliveryPreservingIdempotency } from "@/modules/integrations/fintech-seam";

const retrySchema = z.strictObject({
  deliveryId: z.string().trim().min(1, "deliveryId is required").max(128),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "financial_sync:retry");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const parsed = retrySchema.safeParse(body);
    if (!parsed.success) {
      throw badRequest(
        "Request body must contain a non-empty 'deliveryId' string.",
        "VALIDATION_ERROR",
      );
    }

    const client = getLocalSqliteClient();
    const result = retryWebhookDeliveryPreservingIdempotency(client, {
      tenantId,
      deliveryId: parsed.data.deliveryId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      correlationId,
    });
    return NextResponse.json({ data: result, correlationId }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
