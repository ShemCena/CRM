import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_ID_HEADER, getCorrelationId } from "@/lib/correlation";
import { handleRouteError } from "@/lib/errors";
import { requireSession } from "@/modules/auth-rbac/guards";
import { listWorkspacesForUser } from "@/modules/workspaces/service";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const correlationId = getCorrelationId(req);
  try {
    const session = await requireSession(req);
    const data = await listWorkspacesForUser(session.userId);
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
