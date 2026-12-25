import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import {
  auditLogs,
  companies,
  contacts,
  deals,
  memberships,
  teams,
  tenants,
  user,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import {
  requirePermission,
  type TenantActor,
} from "@/modules/auth-rbac/guards";
import {
  createDealSchema,
  flatCustomFieldsSchema,
} from "@/modules/deals/dto";
import {
  createDeal,
  getDealsSummary,
  getWorkspaceDeal,
  listWorkspaceDeals,
  moveDeal,
  restoreDeal,
  softDeleteDeal,
  updateDeal,
} from "@/modules/deals/service";
import {
  createPipeline,
  getWorkspacePipeline,
  listWorkspacePipelines,
  updatePipeline,
} from "@/modules/pipelines/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

function makeActor(params: {
  userId: string;
  name: string;
  tenantId: string;
  membershipId: string;
  role: TenantActor["role"];
  teamId: string | null;
}): TenantActor {
  return {
    sessionId: randomUUID(),
    userId: params.userId,
    email: `${params.userId}@example.test`,
    name: params.name,
    activeTenantId: params.tenantId,
    tenantId: params.tenantId,
    membershipId: params.membershipId,
    role: params.role,
    teamId: params.teamId,
    status: "ACTIVE",
    repCsvExportEnabled: false,
  };
}

async function expectAppError(
  promise: Promise<unknown>,
  status: number,
  code?: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AppError);
  const appErr = caught as AppError;
  expect(appErr.status).toBe(status);
  if (code) {
    expect(appErr.code).toBe(code);
  }
}

describe("pipelines & deals DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;

  let tenantAId: string;
  let tenantBId: string;
  let team1Id: string;
  let team2Id: string;

  let ownerActor: TenantActor;
  let adminActor: TenantActor;
  let manager1Actor: TenantActor;
  let rep1Actor: TenantActor;
  let rep2Actor: TenantActor;
  let viewerActor: TenantActor;
  let integration1Actor: TenantActor;
  let tenantBOwnerActor: TenantActor;

  let companyTeam1Id: string;
  let companyTeam2Id: string;
  let companyTenantBId: string;
  let contactTeam1Id: string;

  let pipelineAId: string;
  let pipelineBId: string;
  let stageLeadId: string;
  let stageQualId: string;
  let stageWonId: string;
  let stageLostId: string;
  let otherPipelineStageId: string;
  let tenantBPipelineStageId: string;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    const uids = {
      owner: randomUUID(),
      admin: randomUUID(),
      mgr1: randomUUID(),
      rep1: randomUUID(),
      rep2: randomUUID(),
      viewer: randomUUID(),
      integ1: randomUUID(),
      ownerB: randomUUID(),
    };

    await db.insert(user).values(
      Object.entries(uids).map(([label, id]) => ({
        id,
        name: label,
        email: `dp-${label}-${id}@example.test`,
        emailVerified: true,
      })),
    );

    const [tA] = await db
      .insert(tenants)
      .values({ name: "DP Tenant A", slug: `dp-a-${randomUUID()}`, defaultCurrency: "USD" })
      .returning();
    const [tB] = await db
      .insert(tenants)
      .values({ name: "DP Tenant B", slug: `dp-b-${randomUUID()}`, defaultCurrency: "EUR" })
      .returning();
    if (!tA || !tB) throw new Error("Failed to seed tenants");
    tenantAId = tA.id;
    tenantBId = tB.id;

    const [tm1] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Team One", description: "" })
      .returning();
    const [tm2] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Team Two", description: "" })
      .returning();
    if (!tm1 || !tm2) throw new Error("Failed to seed teams");
    team1Id = tm1.id;
    team2Id = tm2.id;

    const insertMember = async (
      tenantId: string,
      userId: string,
      role: TenantActor["role"],
      teamId: string | null,
      name: string,
    ): Promise<TenantActor> => {
      const [m] = await db
        .insert(memberships)
        .values({ tenantId, userId, role, teamId, status: "ACTIVE" })
        .returning();
      if (!m) throw new Error("Failed to insert membership");
      return makeActor({ userId, name, tenantId, membershipId: m.id, role, teamId });
    };

    ownerActor = await insertMember(tenantAId, uids.owner, "OWNER", null, "Owner");
    adminActor = await insertMember(tenantAId, uids.admin, "ADMIN", null, "Admin");
    manager1Actor = await insertMember(tenantAId, uids.mgr1, "MANAGER", team1Id, "Manager 1");
    rep1Actor = await insertMember(tenantAId, uids.rep1, "REP", team1Id, "Rep 1");
    rep2Actor = await insertMember(tenantAId, uids.rep2, "REP", team2Id, "Rep 2");
    viewerActor = await insertMember(tenantAId, uids.viewer, "VIEWER", null, "Viewer");
    integration1Actor = await insertMember(
      tenantAId,
      uids.integ1,
      "INTEGRATION",
      team1Id,
      "Integration 1",
    );
    tenantBOwnerActor = await insertMember(tenantBId, uids.ownerB, "OWNER", null, "Owner B");

    const [c1] = await db
      .insert(companies)
      .values({
        tenantId: tenantAId,
        name: "Alpha Co",
        ownerUserId: rep1Actor.userId,
        teamId: team1Id,
        createdByUserId: ownerActor.userId,
      })
      .returning();
    const [c2] = await db
      .insert(companies)
      .values({
        tenantId: tenantAId,
        name: "Beta Co",
        ownerUserId: rep2Actor.userId,
        teamId: team2Id,
        createdByUserId: ownerActor.userId,
      })
      .returning();
    const [cB] = await db
      .insert(companies)
      .values({
        tenantId: tenantBId,
        name: "Tenant B Co",
        ownerUserId: tenantBOwnerActor.userId,
        teamId: null,
        createdByUserId: tenantBOwnerActor.userId,
      })
      .returning();
    if (!c1 || !c2 || !cB) throw new Error("Failed to seed companies");
    companyTeam1Id = c1.id;
    companyTeam2Id = c2.id;
    companyTenantBId = cB.id;

    const [ct1] = await db
      .insert(contacts)
      .values({
        tenantId: tenantAId,
        companyId: companyTeam1Id,
        firstName: "Jane",
        lastName: "Doe",
        ownerUserId: rep1Actor.userId,
        teamId: team1Id,
        createdByUserId: ownerActor.userId,
      })
      .returning();
    if (!ct1) throw new Error("Failed to seed contact");
    contactTeam1Id = ct1.id;

    const pA = await createPipeline(
      ownerActor,
      {
        name: "Sales Pipeline",
        description: "Primary commercial pipeline",
        isDefault: true,
        stages: [
          { name: "Lead", probability: 10, isWon: false, isLost: false, color: "slate" },
          { name: "Qualified", probability: 50, isWon: false, isLost: false, color: "blue" },
          { name: "Won", probability: 100, isWon: true, isLost: false, color: "emerald" },
          { name: "Lost", probability: 0, isWon: false, isLost: true, color: "rose" },
        ],
      },
      `corr-pa-${randomUUID()}`,
      undefined,
      db,
    );
    pipelineAId = pA.id;
    stageLeadId = pA.stages[0]!.id;
    stageQualId = pA.stages[1]!.id;
    stageWonId = pA.stages[2]!.id;
    stageLostId = pA.stages[3]!.id;

    const p2 = await createPipeline(
      adminActor,
      {
        name: "Partner Pipeline",
        description: "Secondary pipeline",
        isDefault: false,
        currency: "EUR",
        stages: [
          { name: "Inbound", probability: 20, isWon: false, isLost: false, color: "indigo" },
        ],
      },
      `corr-p2-${randomUUID()}`,
      undefined,
      db,
    );
    pipelineBId = p2.id;
    otherPipelineStageId = p2.stages[0]!.id;

    const pTenantB = await createPipeline(
      tenantBOwnerActor,
      {
        name: "Tenant B Pipeline",
        description: "",
        isDefault: true,
        stages: [
          { name: "New", probability: 10, isWon: false, isLost: false, color: "slate" },
        ],
      },
      `corr-pb-${randomUUID()}`,
      undefined,
      db,
    );
    tenantBPipelineStageId = pTenantB.stages[0]!.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("enforces pipeline:manage RBAC and allows read for all members", () => {
    expect(() => requirePermission(ownerActor, "pipeline:manage")).not.toThrow();
    expect(() => requirePermission(adminActor, "pipeline:manage")).not.toThrow();
    for (const denied of [manager1Actor, rep1Actor, viewerActor, integration1Actor]) {
      expect(() => requirePermission(denied, "pipeline:manage")).toThrow(AppError);
      expect(() => requirePermission(denied, "crm:read")).not.toThrow();
    }
    expect(() => requirePermission(viewerActor, "crm:write")).toThrow(AppError);
    expect(() => requirePermission(integration1Actor, "crm:write")).toThrow(AppError);
    expect(() => requirePermission(rep1Actor, "crm:delete")).toThrow(AppError);
  });

  it("isolates pipelines cross-tenant with 404 and rejects duplicate names", async () => {
    const listA = await listWorkspacePipelines(viewerActor, undefined, db);
    expect(listA.map((p) => p.id)).toContain(pipelineAId);
    expect(listA.every((p) => p.name !== "Tenant B Pipeline")).toBe(true);

    await expectAppError(
      getWorkspacePipeline(tenantBOwnerActor, pipelineAId, db),
      404,
      "PIPELINE_NOT_FOUND",
    );

    await expectAppError(
      createPipeline(
        ownerActor,
        {
          name: "sales pipeline",
          description: "",
          isDefault: false,
          stages: [{ name: "Init", probability: 0, isWon: false, isLost: false, color: "slate" }],
        },
        `corr-dup-${randomUUID()}`,
        undefined,
        db,
      ),
      409,
      "PIPELINE_NAME_CONFLICT",
    );
  });

  it("validates DTO constraints (money ints, currency, external pair, flat custom fields)", () => {
    expect(
      createDealSchema.safeParse({
        pipelineId: pipelineAId,
        stageId: stageLeadId,
        title: "Float money",
        valueCents: 100.5,
      }).success,
    ).toBe(false);

    expect(
      createDealSchema.safeParse({
        pipelineId: pipelineAId,
        stageId: stageLeadId,
        title: "Bad currency",
        currency: "us",
      }).success,
    ).toBe(false);

    expect(
      createDealSchema.safeParse({
        pipelineId: pipelineAId,
        stageId: stageLeadId,
        title: "Unpaired ext",
        externalSource: "fintech",
      }).success,
    ).toBe(false);

    expect(
      flatCustomFieldsSchema.safeParse({ nested: { bad: true } }).success,
    ).toBe(false);

    expect(
      flatCustomFieldsSchema.safeParse(JSON.parse('{"__proto__":"x"}')).success,
    ).toBe(false);

    expect(
      flatCustomFieldsSchema.safeParse({ constructor: "x" }).success,
    ).toBe(false);

    expect(
      flatCustomFieldsSchema.safeParse({
        tier: "enterprise",
        arr: { amountCents: 500_000, currency: "USD" },
        tags: ["fintech", "priority"],
      }).success,
    ).toBe(true);
  });

  it("rejects cross-tenant and out-of-scope companyId references with 404", async () => {
    await expectAppError(
      createDeal(
        ownerActor,
        {
          pipelineId: pipelineAId,
          stageId: stageLeadId,
          companyId: companyTenantBId,
          title: "Cross-tenant Co",
          valueCents: 10_000,
        },
        `corr-xtc-${randomUUID()}`,
        undefined,
        db,
      ),
      404,
      "COMPANY_NOT_FOUND",
    );

    await expectAppError(
      createDeal(
        rep1Actor,
        {
          pipelineId: pipelineAId,
          stageId: stageLeadId,
          companyId: companyTeam2Id,
          title: "Out-of-scope Co",
          valueCents: 10_000,
        },
        `corr-oosc-${randomUUID()}`,
        undefined,
        db,
      ),
      404,
      "COMPANY_NOT_FOUND",
    );
  });

  it("handles stage moves, cross-pipeline rejection, Won/Lost closedAt, stageEnteredAt, and safe audits", async () => {
    const deal = await createDeal(
      rep1Actor,
      {
        pipelineId: pipelineAId,
        stageId: stageLeadId,
        companyId: companyTeam1Id,
        primaryContactId: contactTeam1Id,
        title: "Acme 100% Expansion_Q1",
        valueCents: 100_000,
        currency: "USD",
        customFields: { segment: "mid_market" },
      },
      `corr-move-create-${randomUUID()}`,
      undefined,
      db,
    );

    expect(deal.status).toBe("open");
    expect(deal.closedAt).toBeNull();
    expect(deal.ownerUserId).toBe(rep1Actor.userId);
    expect(deal.teamId).toBe(team1Id);

    // Reject stage from another pipeline in same tenant
    await expectAppError(
      moveDeal(
        rep1Actor,
        deal.id,
        { stageId: otherPipelineStageId },
        `corr-badstage-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "INVALID_STAGE_FOR_PIPELINE",
    );

    // Reject stage from another tenant
    await expectAppError(
      moveDeal(
        rep1Actor,
        deal.id,
        { stageId: tenantBPipelineStageId },
        `corr-xtstage-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "INVALID_STAGE_FOR_PIPELINE",
    );

    // Backdate stageEnteredAt so we verify same-stage reorder keeps it and
    // cross-stage move refreshes it.
    const oldEnteredAt = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    await db
      .update(deals)
      .set({ stageEnteredAt: oldEnteredAt })
      .where(eq(deals.id, deal.id));

    const reordered = await moveDeal(
      rep1Actor,
      deal.id,
      { stageId: stageLeadId, position: 5 },
      `corr-reorder-${randomUUID()}`,
      undefined,
      db,
    );
    expect(reordered.position).toBe(5);
    expect(reordered.stageEnteredAt).toBe(oldEnteredAt.toISOString());
    expect(reordered.isStale).toBe(true);

    // Move to Qualified (open) -> refreshes stageEnteredAt, still open
    const movedQual = await moveDeal(
      rep1Actor,
      deal.id,
      { stageId: stageQualId },
      `corr-qual-${randomUUID()}`,
      undefined,
      db,
    );
    expect(movedQual.status).toBe("open");
    expect(movedQual.closedAt).toBeNull();
    expect(new Date(movedQual.stageEnteredAt).getTime()).toBeGreaterThan(
      oldEnteredAt.getTime(),
    );
    expect(movedQual.isStale).toBe(false);

    // Move to Won -> sets status='won' and closedAt
    const won = await moveDeal(
      rep1Actor,
      deal.id,
      { stageId: stageWonId },
      `corr-won-${randomUUID()}`,
      undefined,
      db,
    );
    expect(won.status).toBe("won");
    expect(won.closedAt).not.toBeNull();

    // Move to Lost with sensitive free-text reason -> sets status='lost', no verbatim text in audit
    const secretLostNote = "Confidential pricing objection from CFO";
    const lost = await moveDeal(
      rep1Actor,
      deal.id,
      { stageId: stageLostId, lostReason: secretLostNote },
      `corr-lost-${randomUUID()}`,
      undefined,
      db,
    );
    expect(lost.status).toBe("lost");
    expect(lost.closedAt).not.toBeNull();
    expect(lost.lostReason).toBe(secretLostNote);

    const allMoveAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityId, deal.id),
          eq(auditLogs.action, "deal.stage_moved"),
        ),
      );
    expect(allMoveAudits.length).toBeGreaterThanOrEqual(4);
    const serialized = JSON.stringify(allMoveAudits.map((a) => a.diffSummary));
    expect(serialized).not.toContain(secretLostNote);
    expect(serialized).toContain("lostReasonUpdated");

    // Reopen -> clears closedAt & lostReason
    const reopened = await moveDeal(
      rep1Actor,
      deal.id,
      { stageId: stageQualId },
      `corr-reopen-${randomUUID()}`,
      undefined,
      db,
    );
    expect(reopened.status).toBe("open");
    expect(reopened.closedAt).toBeNull();
    expect(reopened.lostReason).toBeNull();
  });

  it("prevents removing a pipeline stage that still has deals", async () => {
    await expectAppError(
      updatePipeline(
        ownerActor,
        pipelineAId,
        {
          stages: [
            { id: stageLeadId, name: "Lead", probability: 10, isWon: false, isLost: false, color: "slate" },
            { id: stageWonId, name: "Won", probability: 100, isWon: true, isLost: false, color: "emerald" },
            { id: stageLostId, name: "Lost", probability: 0, isWon: false, isLost: true, color: "rose" },
          ],
        },
        `corr-rmstage-${randomUUID()}`,
        undefined,
        db,
      ),
      409,
      "STAGE_IN_USE",
    );
  });

  it("enforces REP / MANAGER / VIEWER / INTEGRATION scoping, staleOnly, LIKE escape, and currency-grouped summary", async () => {
    const rep2Deal = await createDeal(
      rep2Actor,
      {
        pipelineId: pipelineBId,
        stageId: otherPipelineStageId,
        companyId: companyTeam2Id,
        title: "Euro Partner Deal",
        valueCents: 200_000,
        currency: "EUR",
      },
      `corr-r2-${randomUUID()}`,
      undefined,
      db,
    );

    const staleUsdDeal = await createDeal(
      ownerActor,
      {
        pipelineId: pipelineAId,
        stageId: stageQualId,
        title: "Stale Enterprise Deal",
        valueCents: 500_000,
        currency: "USD",
        ownerUserId: rep1Actor.userId,
        teamId: team1Id,
      },
      `corr-stale-${randomUUID()}`,
      undefined,
      db,
    );
    const staleDate = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000);
    await db
      .update(deals)
      .set({ stageEnteredAt: staleDate })
      .where(eq(deals.id, staleUsdDeal.id));

    // REP1 cannot see or mutate REP2's deal (404)
    await expectAppError(
      getWorkspaceDeal(rep1Actor, rep2Deal.id, db),
      404,
      "DEAL_NOT_FOUND",
    );
    await expectAppError(
      updateDeal(
        rep1Actor,
        rep2Deal.id,
        { title: "Nope" },
        `corr-rep1-deny-${randomUUID()}`,
        undefined,
        db,
      ),
      404,
      "DEAL_NOT_FOUND",
    );

    // REP1 cannot reassign owner or team (403)
    await expectAppError(
      createDeal(
        rep1Actor,
        {
          pipelineId: pipelineAId,
          stageId: stageLeadId,
          title: "Spoof owner",
          valueCents: 1000,
          ownerUserId: rep2Actor.userId,
        },
        `corr-spoof-${randomUUID()}`,
        undefined,
        db,
      ),
      403,
      "OWNER_SCOPE_FORBIDDEN",
    );

    // MANAGER1 sees team1 deals only (includes rep1 + staleUsdDeal, excludes rep2Deal)
    const mgrList = await listWorkspaceDeals(
      manager1Actor,
      { limit: 25, staleOnly: false, includeDeleted: false },
      db,
    );
    expect(mgrList.items.map((d) => d.id)).toContain(staleUsdDeal.id);
    expect(mgrList.items.map((d) => d.id)).not.toContain(rep2Deal.id);

    // INTEGRATION1 has same TEAM read scope
    const integList = await listWorkspaceDeals(
      integration1Actor,
      { limit: 25, staleOnly: false, includeDeleted: false },
      db,
    );
    expect(integList.items.map((d) => d.id)).toEqual(
      mgrList.items.map((d) => d.id),
    );

    // VIEWER sees ALL deals in tenant
    const viewerList = await listWorkspaceDeals(
      viewerActor,
      { limit: 25, staleOnly: false, includeDeleted: false },
      db,
    );
    expect(viewerList.items.map((d) => d.id)).toContain(rep2Deal.id);
    expect(viewerList.items.map((d) => d.id)).toContain(staleUsdDeal.id);

    // Cross-tenant GET returns 404
    await expectAppError(
      getWorkspaceDeal(tenantBOwnerActor, rep2Deal.id, db),
      404,
      "DEAL_NOT_FOUND",
    );

    // staleOnly returns only >14d open deals
    const staleList = await listWorkspaceDeals(
      ownerActor,
      { limit: 25, staleOnly: true, includeDeleted: false },
      db,
    );
    expect(staleList.items.map((d) => d.id)).toEqual([staleUsdDeal.id]);

    // LIKE escaping: "100% Expansion_Q1" matches only the literal deal, not everything
    const searchLiteral = await listWorkspaceDeals(
      ownerActor,
      { limit: 25, staleOnly: false, includeDeleted: false, q: "100% Expansion_Q1" },
      db,
    );
    expect(searchLiteral.items).toHaveLength(1);
    expect(searchLiteral.items[0]!.title).toBe("Acme 100% Expansion_Q1");

    const searchNoWildcardMatch = await listWorkspaceDeals(
      ownerActor,
      { limit: 25, staleOnly: false, includeDeleted: false, q: "ExpansionXQ1" },
      db,
    );
    expect(searchNoWildcardMatch.items).toHaveLength(0);

    // Cursor pagination (limit 1)
    const p1 = await listWorkspaceDeals(
      ownerActor,
      { limit: 1, staleOnly: false, includeDeleted: false },
      db,
    );
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listWorkspaceDeals(
      ownerActor,
      { limit: 1, cursor: p1.nextCursor!, staleOnly: false, includeDeleted: false },
      db,
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.items[0]!.id).not.toBe(p1.items[0]!.id);

    // Currency-grouped summary never mixes USD & EUR
    const summary = await getDealsSummary(
      ownerActor,
      { staleOnly: false },
      db,
    );
    expect(summary.staleThresholdDays).toBe(14);
    expect(summary.currencies.map((c) => c.currency)).toEqual(["EUR", "USD"]);
    const eur = summary.currencies.find((c) => c.currency === "EUR")!;
    const usd = summary.currencies.find((c) => c.currency === "USD")!;
    expect(eur.openValueCents).toBe(200_000);
    expect(eur.weightedOpenValueCents).toBe(40_000); // 20% of 200_000
    expect(usd.openValueCents).toBe(600_000); // 100_000 + 500_000
    expect(usd.weightedOpenValueCents).toBe(300_000); // 50% of 600_000
    expect(usd.staleOpenCount).toBe(1);
    expect(summary.totals.dealCount).toBe(3);
    expect(summary.totals.staleOpenCount).toBe(1);

    // Soft-delete + restore RBAC + audit
    await softDeleteDeal(
      manager1Actor,
      staleUsdDeal.id,
      `corr-del-${randomUUID()}`,
      undefined,
      db,
    );
    await expectAppError(
      getWorkspaceDeal(ownerActor, staleUsdDeal.id, db),
      404,
      "DEAL_NOT_FOUND",
    );
    await expectAppError(
      restoreDeal(
        manager1Actor,
        staleUsdDeal.id,
        `corr-mgr-restore-${randomUUID()}`,
        undefined,
        db,
      ),
      403,
      "RESTORE_FORBIDDEN",
    );
    const restored = await restoreDeal(
      adminActor,
      staleUsdDeal.id,
      `corr-adm-restore-${randomUUID()}`,
      undefined,
      db,
    );
    expect(restored.deletedAt).toBeNull();

    // Verify audit entries exist for all core actions
    const dealAuditRows = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityId, staleUsdDeal.id),
        ),
      );
    const actions = dealAuditRows.map((r) => r.action);
    expect(actions).toContain("deal.created");
    expect(actions).toContain("deal.deleted");
    expect(actions).toContain("deal.restored");
  });

  it("enforces Close Won/Lost validation, snoozedUntil PATCH auditing, health, and lastActivityAt", async () => {
    const zeroDeal = await createDeal(
      rep1Actor,
      {
        pipelineId: pipelineAId,
        stageId: stageLeadId,
        companyId: companyTeam1Id,
        title: "Zero Value Deal",
        valueCents: 0,
        currency: "USD",
      },
      `corr-zero-${randomUUID()}`,
      undefined,
      db,
    );

    // Moving to Won with valueCents === 0 fails with 400 CLOSE_WON_REQUIRES_VALUE
    await expectAppError(
      moveDeal(
        rep1Actor,
        zeroDeal.id,
        { stageId: stageWonId },
        `corr-won-zero-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "CLOSE_WON_REQUIRES_VALUE",
    );

    // Moving to Lost without lostReason fails with 400 CLOSE_LOST_REQUIRES_REASON
    await expectAppError(
      moveDeal(
        rep1Actor,
        zeroDeal.id,
        { stageId: stageLostId, lostReason: "   " },
        `corr-lost-blank-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "CLOSE_LOST_REQUIRES_REASON",
    );

    // Give it value and move to Won, then confirm updating valueCents to 0 fails
    await updateDeal(
      rep1Actor,
      zeroDeal.id,
      { valueCents: 50_000 },
      `corr-val-${randomUUID()}`,
      undefined,
      db,
    );
    await moveDeal(
      rep1Actor,
      zeroDeal.id,
      { stageId: stageWonId },
      `corr-won-ok-${randomUUID()}`,
      undefined,
      db,
    );
    await expectAppError(
      updateDeal(
        rep1Actor,
        zeroDeal.id,
        { valueCents: 0 },
        `corr-won-drop-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "CLOSE_WON_REQUIRES_VALUE",
    );

    // Move to Lost with valid reason, then confirm clearing reason fails
    await moveDeal(
      rep1Actor,
      zeroDeal.id,
      { stageId: stageLostId, lostReason: "Budget frozen" },
      `corr-lost-ok-${randomUUID()}`,
      undefined,
      db,
    );
    await expectAppError(
      updateDeal(
        rep1Actor,
        zeroDeal.id,
        { lostReason: "" },
        `corr-lost-clear-${randomUUID()}`,
        undefined,
        db,
      ),
      400,
      "CLOSE_LOST_REQUIRES_REASON",
    );

    // Reopen and verify health + snoozedUntil audit
    await moveDeal(
      rep1Actor,
      zeroDeal.id,
      { stageId: stageQualId },
      `corr-reopen-h-${randomUUID()}`,
      undefined,
      db,
    );
    const freshDeal = await getWorkspaceDeal(rep1Actor, zeroDeal.id, db);
    expect(freshDeal.health).toBe("healthy");
    expect(freshDeal.lastActivityAt).toBeNull();

    const pastClose = await updateDeal(
      rep1Actor,
      zeroDeal.id,
      {
        expectedCloseDate: "2020-01-01",
        snoozedUntil: "2027-01-01T00:00:00.000Z",
      },
      `corr-snooze-${randomUUID()}`,
      undefined,
      db,
    );
    expect(pastClose.health).toBe("at_risk");
    expect(pastClose.snoozedUntil).toBe("2027-01-01T00:00:00.000Z");

    const snoozeLogs = await db
      .select({ diffSummary: auditLogs.diffSummary })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityId, zeroDeal.id),
          eq(auditLogs.action, "deal.updated"),
        ),
      );
    expect(
      snoozeLogs.some((l) => "snoozedUntil" in (l.diffSummary ?? {})),
    ).toBe(true);
  });
});
