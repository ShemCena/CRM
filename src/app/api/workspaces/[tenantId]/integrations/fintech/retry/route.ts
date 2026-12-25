import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getLocalSqliteClient } from "@/db";
import { getCorrelationId } from "@/lib/correlation";
import { handleRouteError } from "@/lib/errors";
import { requirePermission, requireTenantAccess } from "@/modules/auth-rbac/guards";
import { retryWebhookDeliveryPreservingIdempotency } from "@/modules/integrations/fintech-seam";

const retrySchema = z.strictObject({
  deliveryId: z.string().min(1).max(128),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "financial_sync:retry");

    const input = retrySchema.parse(await req.json());
    const client = getLocalSqliteClient();
    const result = retryWebhookDeliveryPreservingIdempotency(client, {
      tenantId,
      deliveryId: input.deliveryId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      correlationId,
    });
    return NextResponse.json({ data: result, correlationId }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
