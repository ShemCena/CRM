import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { updateTaskSchema } from "@/modules/tasks/dto";
import {
  deleteTaskForActor,
  getTaskForActor,
  updateTaskForActor,
} from "@/modules/tasks/service";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; taskId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId, taskId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:read");

    const data = await getTaskForActor(actor, taskId);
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

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; taskId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId, taskId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:write");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = updateTaskSchema.parse(body);
    const data = await updateTaskForActor(
      actor,
      taskId,
      input,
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

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; taskId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req, { requireJsonContentType: false });
    const { tenantId, taskId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:delete");

    const data = await deleteTaskForActor(
      actor,
      taskId,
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
