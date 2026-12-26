import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { restoreContact } from "@/modules/contacts/service";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; contactId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req, { requireJsonContentType: false });
    const { tenantId, contactId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:delete");

    const data = await restoreContact(
      actor,
      contactId,
      correlationId,
      extractRequestAuditMeta(req),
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
