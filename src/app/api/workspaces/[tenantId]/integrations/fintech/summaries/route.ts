import { NextRequest, NextResponse } from "next/server";
import { getLocalSqliteClient } from "@/db";
import { getCorrelationId } from "@/lib/correlation";
import { handleRouteError } from "@/lib/errors";
import { requirePermission, requireTenantAccess } from "@/modules/auth-rbac/guards";
import {
  listExternalAccountSummaries,
  listFinancialSyncAttentionItems,
} from "@/modules/integrations/fintech-seam";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "financial_sync:read");

    const client = getLocalSqliteClient();
    const epCount = client
      .prepare(
        `SELECT COUNT(*) AS cnt FROM "webhook_endpoints" WHERE "tenant_id" = ? AND "is_active" = 1`,
      )
      .get(tenantId) as { cnt: number } | undefined;
    const rawSummaries = listExternalAccountSummaries(client, tenantId);
    const attention = listFinancialSyncAttentionItems(client, tenantId, actor.role);
    const configured = (epCount?.cnt ?? 0) > 0 || rawSummaries.length > 0;
    const hasFailure = attention.length > 0;

    const items = rawSummaries.map((row) => ({
      externalAccountId: String(row.external_account_id ?? ""),
      accountStatus: String(row.account_status ?? "draft"),
      kycStatus: String(row.kyc_status ?? "draft"),
      kycTier: String(row.kyc_tier ?? "unverified"),
      maskedRailLabel: row.masked_payout_hint ? String(row.masked_payout_hint) : null,
      settledVolumeMinor: String(row.period_settled_volume_minor ?? 0),
      currency: String(row.primary_currency ?? "USD"),
      minorUnitExponent: Number(row.minor_unit_exponent ?? 2),
      milestones:
        typeof row.milestones_json === "string"
          ? (JSON.parse(row.milestones_json) as string[])
          : [],
      syncState: hasFailure ? "failed" : "synced",
      lastSyncedAt: row.last_synced_at
        ? new Date(Number(row.last_synced_at)).toISOString()
        : null,
      deepLinkUrl: null,
      activeFailure: hasFailure
        ? {
            errorCode: attention[0]!.errorCode,
            eventId: attention[0]!.eventId,
            correlationId: attention[0]!.correlationId,
          }
        : null,
    }));

    return NextResponse.json(
      { data: { configured, items, attention }, correlationId },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
