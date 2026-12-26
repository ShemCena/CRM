import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { updateTeamSchema } from "@/modules/workspaces/dto";
import {
  deleteWorkspaceTeam,
  updateWorkspaceTeam,
} from "@/modules/workspaces/service";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; teamId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId, teamId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "team:manage");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = updateTeamSchema.parse(body);
    const data = await updateWorkspaceTeam(
      actor,
      teamId,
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
  ctx: { params: Promise<{ tenantId: string; teamId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req, { requireJsonContentType: false });
    const { tenantId, teamId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "team:manage");

    const data = await deleteWorkspaceTeam(
      actor,
      teamId,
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
