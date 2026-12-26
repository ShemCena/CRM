import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  createActivitySchema,
  listActivitiesQuerySchema,
} from "@/modules/activities/dto";
import {
  createActivityForActor,
  listActivitiesForActor,
} from "@/modules/activities/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";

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
    const query = listActivitiesQuerySchema.parse(rawQuery);
    const data = await listActivitiesForActor(actor, query);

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

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:write");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = createActivitySchema.parse(body);
    const data = await createActivityForActor(
      actor,
      input,
      correlationId,
      extractRequestAuditMeta(req),
    );

    return NextResponse.json(
      { data, correlationId },
      {
        status: 201,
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
