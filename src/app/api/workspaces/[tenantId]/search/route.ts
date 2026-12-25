import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { handleRouteError } from "@/lib/errors";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { searchQuerySchema } from "@/modules/dashboard/dto";
import { runGlobalSearchForActor } from "@/modules/dashboard/service";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:read");

    const rawQuery = Object.fromEntries(req.nextUrl.searchParams.entries());
    const query = searchQuerySchema.parse(rawQuery);
    const data = await runGlobalSearchForActor(actor, query.q);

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
