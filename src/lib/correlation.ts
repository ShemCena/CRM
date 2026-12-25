import { randomUUID } from "node:crypto";

export const CORRELATION_ID_HEADER = "x-correlation-id";

const SAFE_CORRELATION_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function getCorrelationId(
  req?: { headers: Pick<Headers, "get"> } | null,
): string {
  const incoming = req?.headers.get(CORRELATION_ID_HEADER)?.trim();
  if (incoming && SAFE_CORRELATION_ID_RE.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}
