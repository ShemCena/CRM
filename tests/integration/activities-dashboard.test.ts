import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import {
  activities,
  auditLogs,
  companies,
  contacts,
  deals,
  leads,
  memberships,
  pipelineStages,
  pipelines,
  tasks,
  teams,
  tenants,
  user,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { createActivitySchema } from "@/modules/activities/dto";
import {
  createActivityForActor,
  deleteActivityForActor,
  listActivitiesForActor,
  updateActivityForActor,
} from "@/modules/activities/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  getDashboardForActor,
  runGlobalSearchForActor,
} from "@/modules/dashboard/service";
import { createTaskSchema } from "@/modules/tasks/dto";
import {
  createTaskForActor,
  deleteTaskForActor,
  listTasksForActor,
  updateTaskForActor,
} from "@/modules/tasks/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";
const DAY_MS = 86_400_000;

function makeActor(opts: {
  tenantId: string;
  userId: string;
  name: string;
  email: string;
  role: TenantActor["role"];
  teamId: string | null;
  membershipId: string;
}): TenantActor {
  return {
    sessionId: randomUUID(),
    userId: opts.userId,
    email: opts.email,
    name: opts.name,
    activeTenantId: opts.tenantId,
    tenantId: opts.tenantId,
    membershipId: opts.membershipId,
    role: opts.role,
    teamId: opts.teamId,
    status: "ACTIVE",
    repCsvExportEnabled: false,
  };
}

describe("activities, tasks, dashboard & search DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;

  const fixedNow = new Date("2026-06-15T12:00:00.000Z");

  let tenantAId: string;
  let tenantBId: string;
  let team1Id: string;
  let team2Id: string;

  let ownerA: TenantActor;
  let manager1: TenantActor;
  let rep1: TenantActor;
  let rep2: TenantActor;
  let ownerB: TenantActor;

  let companyT1Rep1Id: string;
  let companyT2Rep2Id: string;
  let deletedCompanyId: string;
  let tenantBCompanyId: string;
  let dealT1Rep1UsdId: string;
  let dealT2Rep2EurId: string;
  let stageQualId: string;
  let stagePropId: string;
  let stageWonId: string;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    const ownerAId = randomUUID();
    const manager1Id = randomUUID();
    const rep1Id = randomUUID();
    const rep2Id = randomUUID();
    const ownerBId = randomUUID();

    await db.insert(user).values([
      { id: ownerAId, name: "Owner A", email: "ownera@s5.test", emailVerified: true },
      { id: manager1Id, name: "Manager 1", email: "mgr1@s5.test", emailVerified: true },
      { id: rep1Id, name: "Rep 1", email: "rep1@s5.test", emailVerified: true },
      { id: rep2Id, name: "Rep 2", email: "rep2@s5.test", emailVerified: true },
      { id: ownerBId, name: "Owner B", email: "ownerb@s5.test", emailVerified: true },
    ]);

    const [tA] = await db
      .insert(tenants)
      .values({ name: "S5 Alpha", slug: `s5-a-${randomUUID()}`, defaultCurrency: "USD" })
      .returning();
    const [tB] = await db
      .insert(tenants)
      .values({ name: "S5 Beta", slug: `s5-b-${randomUUID()}`, defaultCurrency: "USD" })
      .returning();
    if (!tA || !tB) throw new Error("Failed to seed tenants");
    tenantAId = tA.id;
    tenantBId = tB.id;

    const [tm1] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Team North" })
      .returning();
    const [tm2] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Team South" })
      .returning();
    if (!tm1 || !tm2) throw new Error("Failed to seed teams");
    team1Id = tm1.id;
    team2Id = tm2.id;

    const [mOwnerA] = await db
      .insert(memberships)
      .values({ tenantId: tenantAId, userId: ownerAId, role: "OWNER", status: "ACTIVE" })
      .returning();
    const [mMgr1] = await db
      .insert(memberships)
      .values({ tenantId: tenantAId, userId: manager1Id, role: "MANAGER", teamId: team1Id, status: "ACTIVE" })
      .returning();
    const [mRep1] = await db
      .insert(memberships)
      .values({ tenantId: tenantAId, userId: rep1Id, role: "REP", teamId: team1Id, status: "ACTIVE" })
      .returning();
    const [mRep2] = await db
      .insert(memberships)
      .values({ tenantId: tenantAId, userId: rep2Id, role: "REP", teamId: team2Id, status: "ACTIVE" })
      .returning();
    const [mOwnerB] = await db
      .insert(memberships)
      .values({ tenantId: tenantBId, userId: ownerBId, role: "OWNER", status: "ACTIVE" })
      .returning();
    if (!mOwnerA || !mMgr1 || !mRep1 || !mRep2 || !mOwnerB) {
      throw new Error("Failed to seed memberships");
    }

    ownerA = makeActor({ tenantId: tenantAId, userId: ownerAId, name: "Owner A", email: "ownera@s5.test", role: "OWNER", teamId: null, membershipId: mOwnerA.id });
    manager1 = makeActor({ tenantId: tenantAId, userId: manager1Id, name: "Manager 1", email: "mgr1@s5.test", role: "MANAGER", teamId: team1Id, membershipId: mMgr1.id });
    rep1 = makeActor({ tenantId: tenantAId, userId: rep1Id, name: "Rep 1", email: "rep1@s5.test", role: "REP", teamId: team1Id, membershipId: mRep1.id });
    rep2 = makeActor({ tenantId: tenantAId, userId: rep2Id, name: "Rep 2", email: "rep2@s5.test", role: "REP", teamId: team2Id, membershipId: mRep2.id });
    ownerB = makeActor({ tenantId: tenantBId, userId: ownerBId, name: "Owner B", email: "ownerb@s5.test", role: "OWNER", teamId: null, membershipId: mOwnerB.id });

    // Seed companies
    const [c1] = await db
      .insert(companies)
      .values({
        tenantId: tenantAId,
        name: "Acme North Corp",
        domain: "acmenorth.example",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      })
      .returning();
    const [c2] = await db
      .insert(companies)
      .values({
        tenantId: tenantAId,
        name: "Bravo South GmbH",
        domain: "bravosouth.example",
        ownerUserId: rep2Id,
        teamId: team2Id,
        createdByUserId: rep2Id,
      })
      .returning();
    const [cDel] = await db
      .insert(companies)
      .values({
        tenantId: tenantAId,
        name: "Deleted Co",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
        deletedAt: new Date(fixedNow.getTime() - DAY_MS),
      })
      .returning();
    const [cB] = await db
      .insert(companies)
      .values({
        tenantId: tenantBId,
        name: "Beta Secret 100%_match",
        ownerUserId: ownerBId,
        createdByUserId: ownerBId,
      })
      .returning();

    if (!c1 || !c2 || !cDel || !cB) throw new Error("Failed to seed companies");
    companyT1Rep1Id = c1.id;
    companyT2Rep2Id = c2.id;
    deletedCompanyId = cDel.id;
    tenantBCompanyId = cB.id;

    // Seed contact & leads for scoping + search tests
    await db.insert(contacts).values([
      {
        tenantId: tenantAId,
        companyId: c1.id,
        firstName: "Alice",
        lastName: "100%_match",
        email: "alice@acmenorth.example",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      },
      {
        tenantId: tenantAId,
        companyId: c1.id,
        firstName: "Alex",
        lastName: "1000Xmatch",
        email: "alex@acmenorth.example",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      },
    ]);

    await db.insert(leads).values([
      {
        tenantId: tenantAId,
        status: "new",
        firstName: "Liam",
        lastName: "North",
        companyName: "North Lead Inc",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
        createdAt: new Date(fixedNow.getTime() - 5 * DAY_MS),
      },
      {
        tenantId: tenantAId,
        status: "qualified",
        firstName: "Mia",
        lastName: "North",
        companyName: "North Qualified",
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
        createdAt: new Date(fixedNow.getTime() - 40 * DAY_MS),
      },
      {
        tenantId: tenantAId,
        status: "new",
        firstName: "Noah",
        lastName: "South",
        companyName: "South Lead",
        ownerUserId: rep2Id,
        teamId: team2Id,
        createdByUserId: rep2Id,
        createdAt: new Date(fixedNow.getTime() - 3 * DAY_MS),
      },
    ]);

    // Seed pipeline + stages
    const [pipe] = await db
      .insert(pipelines)
      .values({
        tenantId: tenantAId,
        name: "Default Sales",
        isDefault: true,
        currency: "USD",
        createdByUserId: ownerAId,
      })
      .returning();
    if (!pipe) throw new Error("Failed to seed pipeline");

    const [sQual] = await db
      .insert(pipelineStages)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe.id,
        name: "Qualified",
        sortOrder: 0,
        probability: 25,
        isWon: false,
        isLost: false,
      })
      .returning();
    const [sProp] = await db
      .insert(pipelineStages)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe.id,
        name: "Proposal",
        sortOrder: 1,
        probability: 60,
        isWon: false,
        isLost: false,
      })
      .returning();
    const [sWon] = await db
      .insert(pipelineStages)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe.id,
        name: "Closed Won",
        sortOrder: 2,
        probability: 100,
        isWon: true,
        isLost: false,
      })
      .returning();
    if (!sQual || !sProp || !sWon) throw new Error("Failed to seed stages");
    stageQualId = sQual.id;
    stagePropId = sProp.id;
    stageWonId = sWon.id;

    // Seed deals:
    // - Team1/Rep1 open USD $10,000 in Qualified (25% -> $2,500 weighted), stale (20d in stage)
    // - Team1/Rep1 won USD $5,000 closed 10d ago (20d sales cycle)
    // - Team1/Manager1 open USD $20,000 in Proposal (60% -> $12,000 weighted), fresh (5d in stage)
    // - Team2/Rep2 open EUR €4,000 in Proposal (60% -> €2,400 weighted), stale (30d in stage)
    const [d1] = await db
      .insert(deals)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe.id,
        stageId: stageQualId,
        companyId: c1.id,
        title: "Acme Annual Renewal",
        valueCents: 1_000_000,
        currency: "USD",
        status: "open",
        stageEnteredAt: new Date(fixedNow.getTime() - 20 * DAY_MS),
        createdAt: new Date(fixedNow.getTime() - 25 * DAY_MS),
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      })
      .returning();
    await db.insert(deals).values([
      {
        tenantId: tenantAId,
        pipelineId: pipe.id,
        stageId: stageWonId,
        companyId: c1.id,
        title: "Acme Expansion Won",
        valueCents: 500_000,
        currency: "USD",
        status: "won",
        stageEnteredAt: new Date(fixedNow.getTime() - 10 * DAY_MS),
        closedAt: new Date(fixedNow.getTime() - 10 * DAY_MS),
        createdAt: new Date(fixedNow.getTime() - 30 * DAY_MS),
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      },
      {
        tenantId: tenantAId,
        pipelineId: pipe.id,
        stageId: stagePropId,
        companyId: c1.id,
        title: "Manager North Big Deal",
        valueCents: 2_000_000,
        currency: "USD",
        status: "open",
        stageEnteredAt: new Date(fixedNow.getTime() - 5 * DAY_MS),
        createdAt: new Date(fixedNow.getTime() - 12 * DAY_MS),
        ownerUserId: manager1Id,
        teamId: team1Id,
        createdByUserId: manager1Id,
      },
    ]);
    const [dEur] = await db
      .insert(deals)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe.id,
        stageId: stagePropId,
        companyId: c2.id,
        title: "Bravo EU Deal",
        valueCents: 400_000,
        currency: "EUR",
        status: "open",
        stageEnteredAt: new Date(fixedNow.getTime() - 30 * DAY_MS),
        createdAt: new Date(fixedNow.getTime() - 35 * DAY_MS),
        ownerUserId: rep2Id,
        teamId: team2Id,
        createdByUserId: rep2Id,
      })
      .returning();

    if (!d1 || !dEur) throw new Error("Failed to seed deals");
    dealT1Rep1UsdId = d1.id;
    dealT2Rep2EurId = dEur.id;

    // Seed overdue tasks
    await db.insert(tasks).values([
      {
        tenantId: tenantAId,
        title: "Overdue Older Rep1",
        status: "open",
        priority: "urgent",
        dueAt: new Date(fixedNow.getTime() - 5 * DAY_MS),
        companyId: c1.id,
        dealId: null,
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      },
      {
        tenantId: tenantAId,
        title: "Overdue Newer Rep1",
        status: "open",
        priority: "high",
        dueAt: new Date(fixedNow.getTime() - 2 * DAY_MS),
        dealId: d1.id,
        ownerUserId: rep1Id,
        teamId: team1Id,
        createdByUserId: rep1Id,
      },
      {
        tenantId: tenantAId,
        title: "Overdue Rep2",
        status: "open",
        priority: "medium",
        dueAt: new Date(fixedNow.getTime() - 10 * DAY_MS),
        companyId: c2.id,
        ownerUserId: rep2Id,
        teamId: team2Id,
        createdByUserId: rep2Id,
      },
    ]);
  });

  afterAll(() => {
    handle.close();
  });

  it("enforces mutually exclusive single parent FK on activities", async () => {
    expect(
      createActivitySchema.safeParse({
        activityType: "note",
        subject: "Missing parent",
      }).success,
    ).toBe(false);

    expect(
      createActivitySchema.safeParse({
        activityType: "note",
        subject: "Two parents",
        companyId: companyT1Rep1Id,
        dealId: dealT1Rep1UsdId,
      }).success,
    ).toBe(false);
  });

  it("blocks polymorphic IDOR with 404 on cross-tenant, out-of-scope, and deleted parents", async () => {
    // Cross-tenant parent
    await expect(
      createActivityForActor(
        rep1,
        {
          activityType: "note",
          subject: "IDOR attempt",
          body: "secret",
          companyId: tenantBCompanyId,
          metadata: {},
        },
        randomUUID(),
        undefined,
        db,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);

    // Out-of-scope sibling rep parent (same tenant)
    await expect(
      createActivityForActor(
        rep1,
        {
          activityType: "call",
          subject: "Sibling rep company",
          body: "",
          companyId: companyT2Rep2Id,
          metadata: {},
        },
        randomUUID(),
        undefined,
        db,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);

    // Soft-deleted parent
    await expect(
      createActivityForActor(
        ownerA,
        {
          activityType: "note",
          subject: "Deleted company note",
          body: "",
          companyId: deletedCompanyId,
          metadata: {},
        },
        randomUUID(),
        undefined,
        db,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);

    // Task parent IDOR check
    await expect(
      createTaskForActor(
        manager1,
        {
          title: "Cross-team deal task",
          description: "",
          status: "open",
          priority: "medium",
          dealId: dealT2Rep2EurId,
        },
        randomUUID(),
        undefined,
        db,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);

    // Listing activities for an out-of-scope parent returns 404
    await expect(
      listActivitiesForActor(
        rep1,
        { limit: 25, companyId: companyT2Rep2Id },
        db,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);
  });

  it("never copies raw activity body into audit_logs.diff_summary", async () => {
    const secretBody = "CONFIDENTIAL_NOTE_TOKEN_987654_DO_NOT_AUDIT";
    const updatedBody = "UPDATED_SECRET_PROPOSAL_BODY_123456";

    const created = await createActivityForActor(
      rep1,
      {
        activityType: "note",
        subject: "Q3 Pricing Call",
        body: secretBody,
        occurredAt: "2026-06-14T10:00:00.000Z",
        companyId: companyT1Rep1Id,
        metadata: { channel: "zoom" },
      },
      `act-create-${randomUUID()}`,
      undefined,
      db,
    );

    const updated = await updateActivityForActor(
      rep1,
      created.id,
      { body: updatedBody, subject: "Q3 Pricing Call v2" },
      `act-upd-${randomUUID()}`,
      undefined,
      db,
    );
    expect(updated.subject).toBe("Q3 Pricing Call v2");

    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityType, "activity"),
          eq(auditLogs.entityId, created.id),
        ),
      );

    expect(logs.length).toBe(2);
    const serialized = JSON.stringify(logs.map((l) => l.diffSummary));
    expect(serialized).not.toContain(secretBody);
    expect(serialized).not.toContain(updatedBody);

    const createLog = logs.find((l) => l.action === "activity.created");
    expect(createLog?.diffSummary.bodyBytes).toBe(Buffer.byteLength(secretBody, "utf8"));
    const updateLog = logs.find((l) => l.action === "activity.updated");
    expect(updateLog?.diffSummary.changedFields).toEqual(["subject", "body"]);

    // Verify list pagination & filter
    const page1 = await listActivitiesForActor(
      rep1,
      { limit: 1, companyId: companyT1Rep1Id, activityType: "note" },
      db,
    );
    expect(page1.items.length).toBe(1);
    expect(page1.items[0]?.id).toBe(created.id);

    await deleteActivityForActor(
      ownerA,
      created.id,
      `act-del-${randomUUID()}`,
      undefined,
      db,
    );
    const [afterDel] = await db
      .select()
      .from(activities)
      .where(eq(activities.id, created.id))
      .limit(1);
    expect(afterDel).toBeUndefined();
  });

  it("handles task <=1 parent check, 1-click complete/reopen completed_at, and overdue filtering", async () => {
    expect(
      createTaskSchema.safeParse({
        title: "Two parents",
        companyId: companyT1Rep1Id,
        dealId: dealT1Rep1UsdId,
      }).success,
    ).toBe(false);

    const standalone = await createTaskForActor(
      rep1,
      {
        title: "Prepare deck",
        description: "Private draft notes",
        status: "open",
        priority: "high",
        dueAt: new Date(fixedNow.getTime() + DAY_MS).toISOString(),
      },
      `task-c-${randomUUID()}`,
      undefined,
      db,
    );
    expect(standalone.completedAt).toBeNull();

    const completed = await updateTaskForActor(
      rep1,
      standalone.id,
      { status: "completed" },
      `task-done-${randomUUID()}`,
      undefined,
      db,
    );
    expect(completed.status).toBe("completed");
    expect(completed.completedAt).not.toBeNull();
    expect(completed.completedByUserId).toBe(rep1.userId);

    const reopened = await updateTaskForActor(
      rep1,
      standalone.id,
      { status: "open" },
      `task-reopen-${randomUUID()}`,
      undefined,
      db,
    );
    expect(reopened.status).toBe("open");
    expect(reopened.completedAt).toBeNull();
    expect(reopened.completedByUserId).toBeNull();

    // Check task.completed audit action exists
    const taskLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityType, "task"),
          eq(auditLogs.entityId, standalone.id),
        ),
      );
    expect(taskLogs.some((l) => l.action === "task.completed")).toBe(true);
    expect(JSON.stringify(taskLogs.map((l) => l.diffSummary))).not.toContain(
      "Private draft notes",
    );

    // Verify overdue task filter + cursor pagination
    const overduePage1 = await listTasksForActor(
      ownerA,
      { limit: 1, overdueOnly: true },
      db,
    );
    expect(overduePage1.items.length).toBe(1);
    expect(overduePage1.items[0]?.title).toBe("Overdue Rep2");
    expect(overduePage1.nextCursor).not.toBeNull();

    const overduePage2 = await listTasksForActor(
      ownerA,
      { limit: 2, overdueOnly: true, cursor: overduePage1.nextCursor! },
      db,
    );
    expect(overduePage2.items.map((t) => t.title)).toEqual([
      "Overdue Older Rep1",
      "Overdue Newer Rep1",
    ]);

    await deleteTaskForActor(
      manager1,
      standalone.id,
      `task-del-${randomUUID()}`,
      undefined,
      db,
    );
  });

  it("separates currencies and scopes dashboard KPIs, triage, and stages across OWNER/MANAGER/REP", async () => {
    // Seed an activity for recentActivities label test
    await createActivityForActor(
      rep1,
      {
        activityType: "meeting",
        subject: "Renewal Sync",
        body: "Discussed seats",
        occurredAt: new Date(fixedNow.getTime() - 1 * DAY_MS).toISOString(),
        dealId: dealT1Rep1UsdId,
        metadata: {},
      },
      `dash-act-${randomUUID()}`,
      undefined,
      db,
    );

    // OWNER USD dashboard
    const ownerUsd = await getDashboardForActor(
      ownerA,
      { range: "30d" },
      db,
      fixedNow,
    );
    expect(ownerUsd.currency).toBe("USD");
    expect(ownerUsd.availableCurrencies).toEqual(["USD", "EUR"]);
    // Open USD deals: $10k (25% -> $2.5k) + $20k (60% -> $12k) = $30k open, $14.5k weighted (EUR excluded!)
    expect(ownerUsd.kpis.openPipelineCents).toBe(3_000_000);
    expect(ownerUsd.kpis.weightedForecastCents).toBe(1_450_000);
    expect(ownerUsd.kpis.wonRevenueCents).toBe(500_000);
    expect(ownerUsd.kpis.winRatePct).toBe(100);
    expect(ownerUsd.kpis.avgDealSizeCents).toBe(500_000);
    expect(ownerUsd.kpis.avgSalesCycleDays).toBe(20);
    expect(ownerUsd.kpis.deltas.wonRevenuePct).toBeNull(); // 0 prior revenue => honest null
    expect(ownerUsd.kpis.deltas.openPipelinePct).toBeNull();
    expect(ownerUsd.kpis.deltas.newLeadsPct).toBe(100); // 2 new leads vs 1 prior lead
    expect(ownerUsd.kpis.overdueTasksCount).toBe(3);
    expect(ownerUsd.kpis.staleDealsCount).toBe(2); // 1 USD + 1 EUR open >14d
    expect(ownerUsd.kpis.openLeadsCount).toBe(3);
    expect(ownerUsd.kpis.companiesCount).toBe(2); // soft-deleted excluded
    expect(ownerUsd.kpis.dealsCount).toBe(4);
    expect(ownerUsd.triage.overdueTasks.map((t) => t.title)).toEqual([
      "Overdue Rep2",
      "Overdue Older Rep1",
      "Overdue Newer Rep1",
    ]);
    expect(ownerUsd.triage.overdueTasks[0]?.daysOverdue).toBe(10);
    expect(ownerUsd.triage.staleDeals.map((d) => d.title)).toEqual([
      "Bravo EU Deal",
      "Acme Annual Renewal",
    ]);
    expect(ownerUsd.triage.staleDeals[0]?.daysInStage).toBe(30);
    expect(ownerUsd.pipelineByStage.map((s) => s.stageId)).toEqual([
      stageQualId,
      stagePropId,
      stageWonId,
    ]);
    expect(ownerUsd.pipelineByStage[0]?.totalAmountCents).toBe(1_000_000);
    expect(ownerUsd.pipelineByStage[1]?.totalAmountCents).toBe(2_000_000);
    expect(ownerUsd.pipelineByStage[2]?.totalAmountCents).toBe(500_000);
    expect(ownerUsd.recentActivities[0]?.parentType).toBe("deal");
    expect(ownerUsd.recentActivities[0]?.parentLabel).toBe("Acme Annual Renewal");

    // OWNER EUR dashboard (only €4k open, 0 closed => winRatePct null)
    const ownerEur = await getDashboardForActor(
      ownerA,
      { range: "30d", currency: "EUR" },
      db,
      fixedNow,
    );
    expect(ownerEur.currency).toBe("EUR");
    expect(ownerEur.kpis.openPipelineCents).toBe(400_000);
    expect(ownerEur.kpis.weightedForecastCents).toBe(240_000);
    expect(ownerEur.kpis.wonRevenueCents).toBe(0);
    expect(ownerEur.kpis.winRatePct).toBeNull();
    expect(ownerEur.kpis.avgDealSizeCents).toBeNull();

    // MANAGER (Team 1 only): excludes Rep2's EUR deal & Rep2's overdue task
    const mgrDash = await getDashboardForActor(
      manager1,
      { range: "30d" },
      db,
      fixedNow,
    );
    expect(mgrDash.availableCurrencies).toEqual(["USD"]);
    expect(mgrDash.kpis.openPipelineCents).toBe(3_000_000);
    expect(mgrDash.kpis.overdueTasksCount).toBe(2);
    expect(mgrDash.kpis.staleDealsCount).toBe(1);
    expect(mgrDash.kpis.companiesCount).toBe(1);
    expect(mgrDash.kpis.openLeadsCount).toBe(2);

    // REP 1 (Own only): excludes Manager1's $20k deal
    const repDash = await getDashboardForActor(
      rep1,
      { range: "30d" },
      db,
      fixedNow,
    );
    expect(repDash.kpis.openPipelineCents).toBe(1_000_000);
    expect(repDash.kpis.weightedForecastCents).toBe(250_000);
    expect(repDash.kpis.wonRevenueCents).toBe(500_000);
    expect(repDash.kpis.dealsCount).toBe(2);
    expect(repDash.kpis.overdueTasksCount).toBe(2);
    expect(repDash.kpis.staleDealsCount).toBe(1);

    // Tenant B sees 0 of Tenant A's data
    const betaDash = await getDashboardForActor(
      ownerB,
      { range: "30d" },
      db,
      fixedNow,
    );
    expect(betaDash.kpis.companiesCount).toBe(1);
    expect(betaDash.kpis.dealsCount).toBe(0);
    expect(betaDash.kpis.winRatePct).toBeNull();
  });

  it("escapes LIKE wildcards % and _ and enforces scoping in global search", async () => {
    const literalMatch = await runGlobalSearchForActor(
      rep1,
      "100%_match",
      db,
    );
    expect(literalMatch.contacts.map((c) => c.label)).toEqual([
      "Alice 100%_match",
    ]);
    // Tenant B's "Beta Secret 100%_match" must NEVER leak into Tenant A search
    expect(literalMatch.companies).toEqual([]);

    // Rep 2 cannot see Rep 1's contacts
    const rep2Search = await runGlobalSearchForActor(
      rep2,
      "100%_match",
      db,
    );
    expect(rep2Search.contacts).toEqual([]);

    // Blank query returns empty groups without scanning
    const empty = await runGlobalSearchForActor(ownerA, "   ", db);
    expect(empty.companies).toEqual([]);
    expect(empty.contacts).toEqual([]);
    expect(empty.leads).toEqual([]);
    expect(empty.deals).toEqual([]);
  });

  it("exposes Wave 1b dashboard upgrades: dateRangeLabel, open/closed separation, unified triage with snooze exclusion, closing-soon deals, unassigned leads, and keyAccounts", async () => {
    const soonCloseDate = new Date(fixedNow.getTime() + 7 * DAY_MS)
      .toISOString()
      .slice(0, 10);

    // Seed an unassigned open lead
    const [unassignedLead] = await db
      .insert(leads)
      .values({
        tenantId: tenantAId,
        status: "new",
        firstName: "Unassigned",
        lastName: "Prospect",
        companyName: "Inbound Co",
        email: "inbound@example.test",
        ownerUserId: null,
        teamId: team1Id,
        createdByUserId: ownerA.userId,
        createdAt: new Date(fixedNow.getTime() - 4 * DAY_MS),
      })
      .returning();

    // Seed a closing-soon open deal with no activity in last 7d
    const [pipeRow] = await db
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.tenantId, tenantAId))
      .limit(1);
    const [closingSoonDeal] = await db
      .insert(deals)
      .values({
        tenantId: tenantAId,
        pipelineId: pipeRow!.id,
        stageId: stagePropId,
        companyId: companyT1Rep1Id,
        title: "Closing Soon No Activity",
        valueCents: 1_500_000,
        currency: "USD",
        status: "open",
        expectedCloseDate: soonCloseDate,
        stageEnteredAt: new Date(fixedNow.getTime() - 3 * DAY_MS),
        createdAt: new Date(fixedNow.getTime() - 10 * DAY_MS),
        ownerUserId: rep1.userId,
        teamId: team1Id,
        createdByUserId: rep1.userId,
      })
      .returning();

    // Seed a snoozed overdue task that must be excluded from triage
    const [snoozedTask] = await db
      .insert(tasks)
      .values({
        tenantId: tenantAId,
        title: "Snoozed Overdue Task",
        status: "open",
        priority: "urgent",
        dueAt: new Date(fixedNow.getTime() - 3 * DAY_MS),
        snoozedUntil: new Date(fixedNow.getTime() + 2 * DAY_MS),
        ownerUserId: rep1.userId,
        teamId: team1Id,
        createdByUserId: rep1.userId,
      })
      .returning();

    const dash = await getDashboardForActor(
      ownerA,
      { range: "30d" },
      db,
      fixedNow,
    );

    expect(dash.dateRangeLabel).toBe("Last 30 days");
    // Open USD deals: Acme Annual Renewal ($10k) + Manager North Big Deal ($20k) + Closing Soon ($15k); Won excluded!
    expect(dash.kpis.totalOpenDeals).toBe(3);
    expect(dash.kpis.openPipelineCents).toBe(4_500_000);

    // Stage metrics include avgDaysInStage, conversionPct, atRiskCount, weightedAmountCents
    const wonStage = dash.pipelineByStage.find((s) => s.isWon);
    expect(wonStage?.weightedAmountCents).toBe(0);
    expect(wonStage?.avgDaysInStage).not.toBeNull();
    expect(wonStage?.atRiskCount).toBe(0);

    const qualStage = dash.pipelineByStage.find((s) => s.stageId === stageQualId);
    expect(qualStage?.conversionPct).toBe(100);
    expect(qualStage?.atRiskCount).toBe(1);

    // Unified triage items include closing-soon deal & unassigned lead, exclude snoozed task
    const triageIds = dash.triage.items.map((item) => item.id);
    expect(triageIds).toContain(closingSoonDeal!.id);
    expect(triageIds).toContain(unassignedLead!.id);
    expect(triageIds).not.toContain(snoozedTask!.id);
    expect(dash.triage.overdueTasks.map((t) => t.id)).not.toContain(snoozedTask!.id);

    const closingItem = dash.triage.items.find((i) => i.id === closingSoonDeal!.id);
    expect(closingItem?.kind).toBe("deal");
    expect(closingItem?.priority).toBe("high");
    expect(closingItem?.reason).toContain("no activity in 7d");

    const leadItem = dash.triage.items.find((i) => i.id === unassignedLead!.id);
    expect(leadItem?.kind).toBe("lead");
    expect(leadItem?.reason).toContain("Unassigned open lead");

    // Key accounts return top active open deals without Fintech sync field
    expect(dash.keyAccounts.length).toBeGreaterThanOrEqual(3);
    expect(dash.keyAccounts[0]?.dealId).toBeDefined();
    expect(dash.keyAccounts[0]?.valueCents).toBe(2_000_000);
    expect(dash.keyAccounts[0]?.stageColorHint).toBeTruthy();
    expect(dash.keyAccounts[0]?.health).toBe("healthy");
    const staleKeyAcc = dash.keyAccounts.find((a) => a.dealId === dealT1Rep1UsdId);
    expect(staleKeyAcc?.health).toBe("at_risk");
    expect("fintechSyncStatus" in (dash.keyAccounts[0] ?? {})).toBe(false);

    // Verify task snoozedUntil PATCH & audit
    const nextSnooze = new Date(fixedNow.getTime() + 5 * DAY_MS).toISOString();
    const snoozedUpdated = await updateTaskForActor(
      rep1,
      snoozedTask!.id,
      { snoozedUntil: nextSnooze },
      `task-snooze-${randomUUID()}`,
      undefined,
      db,
    );
    expect(snoozedUpdated.snoozedUntil).toBe(nextSnooze);
    const unsnoozed = await updateTaskForActor(
      rep1,
      snoozedTask!.id,
      { snoozedUntil: null },
      `task-unsnooze-${randomUUID()}`,
      undefined,
      db,
    );
    expect(unsnoozed.snoozedUntil).toBeNull();
  });
});
