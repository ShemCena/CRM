import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getLocalSqliteClient } from "@/db";
import { getCorrelationId } from "@/lib/correlation";
import { badRequest, handleRouteError } from "@/lib/errors";
import { requirePermission, requireTenantAccess } from "@/modules/auth-rbac/guards";
import {
  buildSyncFailureDto,
  listExternalAccountSummaries,
  listFinancialSyncAttentionItems,
} from "@/modules/integrations/fintech-seam";

const uuidSchema = z.uuid();

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId);
    requirePermission(actor, "financial_sync:read");

    const rawCompanyId = req.nextUrl.searchParams.get("companyId")?.trim() || undefined;
    if (rawCompanyId && !uuidSchema.safeParse(rawCompanyId).success) {
      throw badRequest("companyId must be a valid UUID.", "INVALID_COMPANY_ID");
    }

    const client = getLocalSqliteClient();
    const activeEndpoint = client
      .prepare(
        `SELECT "id" FROM "webhook_endpoints" WHERE "tenant_id" = ? AND "is_active" = 1 LIMIT 1`,
      )
      .get(tenantId) as { id: string } | undefined;
    const rawSummaries = listExternalAccountSummaries(client, tenantId, rawCompanyId);
    const attention = listFinancialSyncAttentionItems(client, tenantId, actor.role);
    const configured = Boolean(activeEndpoint) || rawSummaries.length > 0;

    // Group failures by aggregateId (externalAccountId) so one company's failure
    // does not poison unrelated companies.
    const failureByAggregateId = new Map<string, (typeof attention)[number]>();
    for (const item of attention) {
      if (!failureByAggregateId.has(item.aggregateId)) {
        failureByAggregateId.set(item.aggregateId, item);
      }
    }

    const items = rawSummaries.map((row) => {
      const externalAccountId = String(row.external_account_id ?? "");
      const lastSyncedAt = row.last_synced_at
        ? new Date(Number(row.last_synced_at)).toISOString()
        : null;
      const matchedFailure = failureByAggregateId.get(externalAccountId) ?? null;

      return {
        externalAccountId,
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
        syncState: matchedFailure ? ("Failed" as const) : ("Synced" as const),
        lastSyncedAt,
        deepLinkUrl: null,
        activeFailure: matchedFailure
          ? buildSyncFailureDto(
              matchedFailure,
              lastSyncedAt,
              activeEndpoint?.id ?? null,
            )
          : null,
      };
    });

    return NextResponse.json(
      { data: { configured, items, attention }, correlationId },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
