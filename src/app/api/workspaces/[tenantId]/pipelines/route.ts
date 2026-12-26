import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import {
  requirePermission,
  requireTenantAccess,
} from "@/modules/auth-rbac/guards";
import {
  createPipelineSchema,
  listPipelinesQuerySchema,
} from "@/modules/pipelines/dto";
import {
  createPipeline,
  listWorkspacePipelines,
} from "@/modules/pipelines/service";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "crm:read");

    const query = listPipelinesQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams.entries()),
    );
    const data = await listWorkspacePipelines(actor, {
      includeArchived: query.includeArchived,
    });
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
    requirePermission(actor, "pipeline:manage");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = createPipelineSchema.parse(body);
    const data = await createPipeline(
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
