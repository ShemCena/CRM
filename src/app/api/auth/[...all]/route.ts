import { toNextJsHandler } from "better-auth/next-js";
import type { NextRequest } from "next/server";
import { getCorrelationId } from "@/lib/correlation";
import { forbidden, handleRouteError } from "@/lib/errors";
import { getAuth } from "@/modules/auth-rbac/auth";

function isSignUpPath(req: NextRequest): boolean {
  let pathname: string;
  try {
    pathname = decodeURIComponent(req.nextUrl.pathname).toLowerCase();
  } catch {
    return true;
  }
  const segments = pathname.split("/").filter(Boolean);
  return segments.some((segment) => segment === "sign-up");
}

function getHandler() {
  return toNextJsHandler(getAuth());
}

export async function GET(req: NextRequest): Promise<Response> {
  if (isSignUpPath(req)) {
    return handleRouteError(
      forbidden("Public sign-up is disabled", "SIGN_UP_DISABLED"),
      getCorrelationId(req),
    );
  }
  try {
    return await getHandler().GET(req);
  } catch (err) {
    return handleRouteError(err, getCorrelationId(req));
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  if (isSignUpPath(req)) {
    return handleRouteError(
      forbidden("Public sign-up is disabled", "SIGN_UP_DISABLED"),
      getCorrelationId(req),
    );
  }
  try {
    return await getHandler().POST(req);
  } catch (err) {
    return handleRouteError(err, getCorrelationId(req));
  }
}
