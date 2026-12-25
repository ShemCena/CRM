import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CORRELATION_ID_HEADER } from "@/lib/correlation";
import { logger } from "@/lib/logger";

export type FieldErrors = Record<string, string[]>;

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    correlationId: string;
    fieldErrors?: FieldErrors;
  };
}

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fieldErrors?: FieldErrors;

  constructor(
    code: string,
    message: string,
    status: number,
    fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export function badRequest(
  message: string,
  code = "BAD_REQUEST",
  fieldErrors?: FieldErrors,
): AppError {
  return new AppError(code, message, 400, fieldErrors);
}

export function unauthorized(
  message = "Authentication required",
  code = "UNAUTHORIZED",
): AppError {
  return new AppError(code, message, 401);
}

export function forbidden(
  message = "You do not have permission to perform this action",
  code = "FORBIDDEN",
): AppError {
  return new AppError(code, message, 403);
}

export function notFound(
  message = "Resource not found",
  code = "NOT_FOUND",
): AppError {
  return new AppError(code, message, 404);
}

export function conflict(
  message: string,
  code = "CONFLICT",
): AppError {
  return new AppError(code, message, 409);
}

function toFieldErrors(error: ZodError): FieldErrors {
  const fieldErrors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    const list = fieldErrors[key] ?? [];
    list.push(issue.message);
    fieldErrors[key] = list;
  }
  return fieldErrors;
}

function jsonError(
  status: number,
  body: ErrorEnvelope,
  correlationId: string,
): NextResponse<ErrorEnvelope> {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      [CORRELATION_ID_HEADER]: correlationId,
    },
  });
}

export function handleRouteError(
  err: unknown,
  correlationId: string,
): NextResponse<ErrorEnvelope> {
  if (err instanceof AppError) {
    return jsonError(
      err.status,
      {
        error: {
          code: err.code,
          message: err.message,
          correlationId,
          ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        },
      },
      correlationId,
    );
  }

  if (err instanceof ZodError) {
    return jsonError(
      400,
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload",
          correlationId,
          fieldErrors: toFieldErrors(err),
        },
      },
      correlationId,
    );
  }

  logger.error("Unhandled route error", { correlationId, err });

  return jsonError(
    500,
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
        correlationId,
      },
    },
    correlationId,
  );
}
