import { NextRequest, NextResponse } from "next/server";
import { getLocalSqliteClient } from "@/db";
import { getCorrelationId } from "@/lib/correlation";
import { getEnv } from "@/lib/env";
import { AppError, handleRouteError } from "@/lib/errors";
import { createStaticKeyProvider, openSecret } from "@/lib/secret-box";
import {
  applyFintechEventOnSqlite,
  fintechToCrmEventSchema,
  verifyFintechHmac,
} from "@/modules/integrations/fintech-seam";

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > 262_144) {
      throw new AppError("PAYLOAD_TOO_LARGE", "Payload exceeds 256 KiB limit.", 413);
    }

    const endpointId = req.headers.get("x-endpoint-id")?.trim() ?? "";
    if (!endpointId) {
      throw new AppError("UNAUTHENTICATED", "Missing X-Endpoint-Id header.", 401);
    }

    const client = getLocalSqliteClient();
    const endpoint = client
      .prepare(
        `SELECT "id", "tenant_id", "signing_secret_ciphertext", "signing_secret_key_version",
                "previous_secret_ciphertext", "previous_secret_key_version", "previous_secret_expires_at", "is_active"
         FROM "webhook_endpoints" WHERE "id" = ? LIMIT 1`,
      )
      .get(endpointId) as
      | {
          id: string;
          tenant_id: string;
          signing_secret_ciphertext: string | null;
          signing_secret_key_version: number;
          previous_secret_ciphertext: string | null;
          previous_secret_key_version: number | null;
          previous_secret_expires_at: number | null;
          is_active: number;
        }
      | undefined;

    if (!endpoint || endpoint.is_active !== 1 || !endpoint.signing_secret_ciphertext) {
      throw new AppError("NOT_FOUND", "Active webhook endpoint not found.", 404);
    }

    const kek = getEnv().WEBHOOK_SIGNING_KEK?.trim();
    if (!kek) {
      throw new AppError("INTERNAL_ERROR", "Webhook decryption key not configured.", 500);
    }
    const keysByVersion: Record<number, string> = {
      [endpoint.signing_secret_key_version]: kek,
    };
    if (
      endpoint.previous_secret_key_version !== null &&
      endpoint.previous_secret_key_version !== undefined
    ) {
      keysByVersion[endpoint.previous_secret_key_version] = kek;
    }
    const keyProvider = createStaticKeyProvider(keysByVersion);
    const currentSecret = await openSecret(
      endpoint.signing_secret_ciphertext,
      {
        tenantId: endpoint.tenant_id,
        endpointId: endpoint.id,
        keyVersion: endpoint.signing_secret_key_version,
      },
      keyProvider,
    );
    const previousSecret =
      endpoint.previous_secret_ciphertext && endpoint.previous_secret_key_version
        ? await openSecret(
            endpoint.previous_secret_ciphertext,
            {
              tenantId: endpoint.tenant_id,
              endpointId: endpoint.id,
              keyVersion: endpoint.previous_secret_key_version,
            },
            keyProvider,
          )
        : null;

    verifyFintechHmac({
      rawBody,
      timestampHeader: req.headers.get("x-signature-timestamp"),
      signatureHeader: req.headers.get("x-signature-256"),
      secret: currentSecret,
      previousSecret,
      previousSecretExpiresAt: endpoint.previous_secret_expires_at,
    });

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new AppError("VALIDATION_ERROR", "Invalid JSON body.", 400);
    }
    const parsed = fintechToCrmEventSchema.safeParse(json);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Payload failed strict contract validation.", 400);
    }

    const outcome = applyFintechEventOnSqlite(client, {
      tenantId: endpoint.tenant_id,
      event: parsed.data,
      rawBody,
    });

    return NextResponse.json({ data: outcome, correlationId }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
