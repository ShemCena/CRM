import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { assertValidMutationRequest } from "@/lib/csrf";
import { badRequest, handleRouteError } from "@/lib/errors";
import { extractRequestAuditMeta } from "@/modules/audit/service";
import { requireSession } from "@/modules/auth-rbac/guards";
import { switchWorkspaceSchema } from "@/modules/workspaces/dto";
import { switchWorkspace } from "@/modules/workspaces/service";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    assertValidMutationRequest(req);
    const session = await requireSession(req);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw badRequest("Invalid JSON payload", "INVALID_JSON");
    }

    const input = switchWorkspaceSchema.parse(body);
    const data = await switchWorkspace(
      session,
      input.tenantId,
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
