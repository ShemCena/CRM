import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import { updatePipelineSchema } from "@/modules/pipelines/dto";
import {
  getWorkspacePipeline,
  updatePipeline,
} from "@/modules/pipelines/service";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string; pipelineId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId, pipelineId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:read");

    const data = await getWorkspacePipeline(actor, pipelineId);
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
  ctx: { params: Promise<{ tenantId: string; pipelineId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const { tenantId, pipelineId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "pipeline:manage");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = updatePipelineSchema.parse(body);
    const data = await updatePipeline(
      actor,
      pipelineId,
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
