import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createLocalSqliteDb,
  type Database,
  type LocalSqliteHandle,
} from "@/db";
import {
  activities,
  auditLogs,
  contacts,
  deals,
  memberships,
  pipelines,
  pipelineStages,
  teams,
  tenants,
  user,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  createCompanySchema,
  listCompaniesQuerySchema,
  normalizeDomain,
  updateCompanySchema,
} from "@/modules/companies/dto";
import {
  createCompany,
  deleteCompany,
  getCompaniesSummary,
  getCompanyById,
  listCompanies,
  restoreCompany,
  updateCompany,
} from "@/modules/companies/service";
import {
  listContactsQuerySchema,
} from "@/modules/contacts/dto";
import {
  listContacts,
} from "@/modules/contacts/service";
import {
  createCustomFieldSchema,
  listCustomFieldsQuerySchema,
  updateCustomFieldSchema,
} from "@/modules/custom-fields/dto";
import {
  archiveCustomField,
  createCustomField,
  listCustomFields,
  updateCustomField,
} from "@/modules/custom-fields/service";
import { clearCustomFieldsSchemaCache } from "@/modules/custom-fields/validator";
import { runMigrations } from "../../scripts/migrate.mjs";

function makeActor(params: {
  tenantId: string;
  userId: string;
  membershipId: string;
  role: TenantActor["role"];
  teamId: string | null;
  name: string;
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
  expectedStatus: number,
  expectedCode?: string,
): Promise<AppError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.status).toBe(expectedStatus);
    if (expectedCode) {
      expect(appErr.code).toBe(expectedCode);
    }
    return appErr;
  }
  throw new Error(`Expected AppError(${expectedStatus}, ${expectedCode ?? "*"})`);
}

describe("custom-fields & companies DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;

  let tenantAId: string;
  let tenantBId: string;
  let teamAlphaId: string;
  let teamBetaId: string;
  let teamBId: string;

  let ownerA: TenantActor;
  let adminA: TenantActor;
  let managerAlpha: TenantActor;
  let repAlpha1: TenantActor;
  let repAlpha2: TenantActor;
  let repBeta: TenantActor;
  let viewerA: TenantActor;
  let integrationAlpha: TenantActor;
  let ownerB: TenantActor;

  beforeAll(async () => {
    process.env.AUDIT_IP_SALT = "test-salt-companies-1234567890";
    clearCustomFieldsSchemaCache();
    handle = createLocalSqliteDb(":memory:");
    runMigrations(handle.client);
    db = handle.db;

    const users = Array.from({ length: 9 }, (_, idx) => ({
      id: randomUUID(),
      name: `User ${idx}`,
      email: `user-${idx}-${randomUUID()}@example.test`,
      emailVerified: true,
    }));
    await db.insert(user).values(users);

    const [tA] = await db
      .insert(tenants)
      .values({
        name: "Tenant A",
        slug: `tenant-a-${randomUUID()}`,
        defaultCurrency: "USD",
      })
      .returning();
    const [tB] = await db
      .insert(tenants)
      .values({
        name: "Tenant B",
        slug: `tenant-b-${randomUUID()}`,
        defaultCurrency: "EUR",
      })
      .returning();
    if (!tA || !tB) throw new Error("Failed to seed tenants");
    tenantAId = tA.id;
    tenantBId = tB.id;

    const [alpha] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Alpha" })
      .returning();
    const [beta] = await db
      .insert(teams)
      .values({ tenantId: tenantAId, name: "Beta" })
      .returning();
    const [teamB] = await db
      .insert(teams)
      .values({ tenantId: tenantBId, name: "Tenant B Team" })
      .returning();
    if (!alpha || !beta || !teamB) throw new Error("Failed to seed teams");
    teamAlphaId = alpha.id;
    teamBetaId = beta.id;
    teamBId = teamB.id;

    const seedMember = async (
      tenantId: string,
      u: { id: string; name: string },
      role: TenantActor["role"],
      teamId: string | null,
    ): Promise<TenantActor> => {
      const [m] = await db
        .insert(memberships)
        .values({
          tenantId,
          userId: u.id,
          role,
          teamId,
          status: "ACTIVE",
        })
        .returning();
      if (!m) throw new Error("Failed to seed membership");
      return makeActor({
        tenantId,
        userId: u.id,
        membershipId: m.id,
        role,
        teamId,
        name: u.name,
      });
    };

    ownerA = await seedMember(tenantAId, users[0]!, "OWNER", null);
    adminA = await seedMember(tenantAId, users[1]!, "ADMIN", null);
    managerAlpha = await seedMember(tenantAId, users[2]!, "MANAGER", teamAlphaId);
    repAlpha1 = await seedMember(tenantAId, users[3]!, "REP", teamAlphaId);
    repAlpha2 = await seedMember(tenantAId, users[4]!, "REP", teamAlphaId);
    repBeta = await seedMember(tenantAId, users[5]!, "REP", teamBetaId);
    viewerA = await seedMember(tenantAId, users[6]!, "VIEWER", null);
    integrationAlpha = await seedMember(
      tenantAId,
      users[7]!,
      "INTEGRATION",
      teamAlphaId,
    );
    ownerB = await seedMember(tenantBId, users[8]!, "OWNER", teamBId);
  });

  afterAll(() => {
    handle?.close();
  });

  it("validates custom field definitions, all 8 types, archive preservation, and cross-tenant 404", async () => {
    const corr = randomUUID();

    // Create fields covering all 8 types
    const textField = await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "account_note",
        label: "Account Note",
        fieldType: "text",
        isRequired: true,
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "score",
        label: "Score",
        fieldType: "number",
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "budget",
        label: "Budget",
        fieldType: "currency",
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "renewal_date",
        label: "Renewal Date",
        fieldType: "date",
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "is_vip",
        label: "VIP",
        fieldType: "boolean",
      }),
      corr,
      undefined,
      db,
    );
    const selectField = await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "tier",
        label: "Tier",
        fieldType: "select",
        options: [
          { value: "enterprise", label: "Enterprise", color: "blue" },
          { value: "mid_market", label: "Mid-Market", color: "green" },
        ],
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "regions",
        label: "Regions",
        fieldType: "multiselect",
        options: [
          { value: "na", label: "NA" },
          { value: "eu", label: "EU" },
          { value: "apac", label: "APAC" },
        ],
      }),
      corr,
      undefined,
      db,
    );
    await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: "docs_url",
        label: "Docs URL",
        fieldType: "url",
      }),
      corr,
      undefined,
      db,
    );

    // Duplicate field key -> 409
    await expectAppError(
      createCustomField(
        ownerA,
        createCustomFieldSchema.parse({
          entityType: "company",
          fieldKey: "tier",
          label: "Dup Tier",
          fieldType: "text",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "CUSTOM_FIELD_KEY_EXISTS",
    );

    // Cross-tenant archive -> 404
    await expectAppError(
      archiveCustomField(ownerB, textField.id, corr, undefined, db),
      404,
      "CUSTOM_FIELD_NOT_FOUND",
    );

    // Reject missing required field
    await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Missing Req Co",
          customFields: {},
        }),
        corr,
        undefined,
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );

    // Reject float currency amountCents
    const floatErr = await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Float Money Co",
          customFields: {
            account_note: "ok",
            budget: { amountCents: 123.45, currency: "USD" },
          },
        }),
        corr,
        undefined,
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );
    expect(floatErr.fieldErrors?.["customFields.budget.amountCents"]).toBeDefined();

    // Reject javascript: URL XSS vector
    const xssErr = await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "XSS URL Co",
          customFields: {
            account_note: "ok",
            docs_url: "javascript:alert(1)",
          },
        }),
        corr,
        undefined,
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );
    expect(xssErr.fieldErrors?.["customFields.docs_url"]).toBeDefined();

    // Reject unknown custom field key
    await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Unknown CF Co",
          customFields: {
            account_note: "ok",
            rogue_key: "nope",
          },
        }),
        corr,
        undefined,
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );

    // Valid company with all 8 custom field types
    const company = await createCompany(
      ownerA,
      createCompanySchema.parse({
        name: "Acme Holdings",
        domain: "https://www.ACME.com/about?ref=1",
        industry: "Fintech",
        annualRevenueCents: 5_000_000_00,
        customFields: {
          account_note: "Strategic partner",
          score: 98.5,
          budget: { amountCents: 250000, currency: "USD" },
          renewal_date: "2027-06-30",
          is_vip: true,
          tier: "enterprise",
          regions: ["na", "eu", "na"],
          docs_url: "https://docs.acme.com/api",
        },
      }),
      corr,
      undefined,
      db,
    );

    expect(company.domain).toBe("acme.com");
    expect(company.currency).toBe("USD");
    expect(company.customFields.regions).toEqual(["na", "eu"]);

    // Update custom field label and ensure updated cache
    const updatedField = await updateCustomField(
      adminA,
      selectField.id,
      updateCustomFieldSchema.parse({ label: "Account Tier" }),
      corr,
      undefined,
      db,
    );
    expect(updatedField.label).toBe("Account Tier");

    // Archive textField -> cannot recreate same key, existing stored value stays intact on update
    await archiveCustomField(ownerA, textField.id, corr, undefined, db);
    await expectAppError(
      createCustomField(
        ownerA,
        createCustomFieldSchema.parse({
          entityType: "company",
          fieldKey: "account_note",
          label: "Recreated",
          fieldType: "number",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "CUSTOM_FIELD_KEY_EXISTS",
    );

    const activeFields = await listCustomFields(
      viewerA,
      listCustomFieldsQuerySchema.parse({ entityType: "company" }),
      db,
    );
    expect(activeFields.some((f) => f.fieldKey === "account_note")).toBe(false);

    const patchedCompany = await updateCompany(
      ownerA,
      company.id,
      updateCompanySchema.parse({
        customFields: { score: 99 },
      }),
      corr,
      undefined,
      db,
    );
    expect(patchedCompany.customFields.account_note).toBe("Strategic partner");
    expect(patchedCompany.customFields.score).toBe(99);
  });

  it("enforces domain/external dedupe, paired external keys, scoping, LIKE escaping, cf filters, pagination, summary, soft-delete/restore, and audit atomicity", async () => {
    const corr = randomUUID();

    // Normalize domain helper sanity
    expect(normalizeDomain("http://www.Example.ORG:8080/pricing")).toBe(
      "example.org",
    );

    // Reject unpaired externalSource / externalId
    expect(
      createCompanySchema.safeParse({
        name: "Unpaired Co",
        externalSource: "fintech",
      }).success,
    ).toBe(false);

    // REP creates own company (defaults owner & team)
    const rep1Co = await createCompany(
      repAlpha1,
      createCompanySchema.parse({
        name: "Growth 50% Corp",
        domain: "growth50.io",
        annualRevenueCents: 1_200_000,
        externalSource: "fintech",
        externalId: "ext-100",
        customFields: { is_vip: true, tier: "mid_market", regions: ["eu"] },
      }),
      corr,
      undefined,
      db,
    );
    expect(rep1Co.ownerUserId).toBe(repAlpha1.userId);
    expect(rep1Co.teamId).toBe(teamAlphaId);

    // REP cannot assign another owner or team -> 403
    await expectAppError(
      createCompany(
        repAlpha1,
        createCompanySchema.parse({
          name: "Bad Assign",
          ownerUserId: repAlpha2.userId,
        }),
        corr,
        undefined,
        db,
      ),
      403,
      "ASSIGNMENT_SCOPE_FORBIDDEN",
    );

    // Sibling REP cannot read or update rep1's company -> 404
    await expectAppError(
      getCompanyById(repAlpha2, rep1Co.id, db),
      404,
      "COMPANY_NOT_FOUND",
    );
    await expectAppError(
      updateCompany(
        repAlpha2,
        rep1Co.id,
        updateCompanySchema.parse({ name: "Hijack" }),
        corr,
        undefined,
        db,
      ),
      404,
      "COMPANY_NOT_FOUND",
    );

    // Duplicate domain -> 409
    await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Dup Domain",
          domain: "WWW.GROWTH50.IO/home",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "COMPANY_DOMAIN_EXISTS",
    );

    // Duplicate external key -> 409
    await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Dup External",
          externalSource: "fintech",
          externalId: "ext-100",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "COMPANY_EXTERNAL_KEY_EXISTS",
    );

    // Create a Beta team company in EUR + a Tenant B company
    const betaCo = await createCompany(
      repBeta,
      createCompanySchema.parse({
        name: "Euro Beta GmbH",
        domain: "eurobeta.de",
        annualRevenueCents: 3_000_000,
        currency: "EUR",
        customFields: { tier: "enterprise", is_vip: false },
      }),
      corr,
      undefined,
      db,
    );
    const tenantBCo = await createCompany(
      ownerB,
      createCompanySchema.parse({
        name: "Other Tenant Co",
        domain: "acme.com", // Allowed in separate tenant!
      }),
      corr,
      undefined,
      db,
    );
    expect(tenantBCo.currency).toBe("EUR");

    // Cross-tenant GET -> 404
    await expectAppError(
      getCompanyById(ownerA, tenantBCo.id, db),
      404,
      "COMPANY_NOT_FOUND",
    );

    // MANAGER (Alpha) sees Alpha only, 404 on Beta, 403 assigning Beta owner
    await expectAppError(
      getCompanyById(managerAlpha, betaCo.id, db),
      404,
      "COMPANY_NOT_FOUND",
    );
    await expectAppError(
      createCompany(
        managerAlpha,
        createCompanySchema.parse({
          name: "Cross Team Owner",
          ownerUserId: repBeta.userId,
        }),
        corr,
        undefined,
        db,
      ),
      403,
      "ASSIGNMENT_SCOPE_FORBIDDEN",
    );

    // INTEGRATION (Alpha) reads Alpha only
    const intList = await listCompanies(
      integrationAlpha,
      listCompaniesQuerySchema.parse({}),
      db,
    );
    expect(intList.items.map((c) => c.id)).toEqual([rep1Co.id]);

    // VIEWER cannot pass includeDeleted=true -> 403
    await expectAppError(
      listCompanies(
        viewerA,
        listCompaniesQuerySchema.parse({ includeDeleted: true }),
        db,
      ),
      403,
      "INSUFFICIENT_PERMISSION",
    );

    // LIKE-escaped search for literal "50%"
    const likePage = await listCompanies(
      ownerA,
      listCompaniesQuerySchema.parse({ q: "50%" }),
      db,
    );
    expect(likePage.items.map((c) => c.id)).toEqual([rep1Co.id]);

    // Allowlisted cf filters
    const cfPage = await listCompanies(
      ownerA,
      listCompaniesQuerySchema.parse({
        cf: { is_vip: "true", regions: "eu", tier: "mid_market" },
      }),
      db,
    );
    expect(cfPage.items.map((c) => c.id)).toEqual([rep1Co.id]);

    // Reject unknown cf filter key
    await expectAppError(
      listCompanies(
        ownerA,
        listCompaniesQuerySchema.parse({ cf: { nonexistent: "1" } }),
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );

    // Cursor pagination with limit=2 across tenant A (3 active companies)
    const p1 = await listCompanies(
      ownerA,
      listCompaniesQuerySchema.parse({ limit: 2 }),
      db,
    );
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();

    const p2 = await listCompanies(
      ownerA,
      listCompaniesQuerySchema.parse({ limit: 2, cursor: p1.nextCursor! }),
      db,
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    const seenIds = new Set([...p1.items, ...p2.items].map((c) => c.id));
    expect(seenIds.size).toBe(3);

    // Summary KPI strip grouped safely by currency (never summing USD + EUR!)
    const ownerSummary = await getCompaniesSummary(ownerA, db);
    expect(ownerSummary.cards).toHaveLength(4);
    expect(ownerSummary.revenueByCurrency).toHaveLength(2);
    const usdTotal = ownerSummary.revenueByCurrency.find((r) => r.currency === "USD");
    const eurTotal = ownerSummary.revenueByCurrency.find((r) => r.currency === "EUR");
    expect(usdTotal?.totalCents).toBe(500_000_000 + 1_200_000);
    expect(eurTotal?.totalCents).toBe(3_000_000);
    const revCard = ownerSummary.cards.find((c) => c.key === "annual_revenue");
    expect(revCard?.currency).toBe("USD");
    expect(revCard?.value).toBe(500_000_000 + 1_200_000);

    // Scoped summary for REP
    const repSummary = await getCompaniesSummary(repAlpha1, db);
    expect(repSummary.cards.find((c) => c.key === "total")?.value).toBe(1);

    // Soft-delete by manager Alpha -> hidden from default list, 404 on GET
    await deleteCompany(managerAlpha, rep1Co.id, corr, undefined, db);
    await expectAppError(
      getCompanyById(ownerA, rep1Co.id, db),
      404,
      "COMPANY_NOT_FOUND",
    );

    // External key stays reserved across soft-delete (prevents sync resurrection forks)
    await expectAppError(
      createCompany(
        ownerA,
        createCompanySchema.parse({
          name: "Resurrection Attempt",
          externalSource: "fintech",
          externalId: "ext-100",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "COMPANY_EXTERNAL_KEY_EXISTS",
    );

    // Manager cannot restore -> 403
    await expectAppError(
      restoreCompany(managerAlpha, rep1Co.id, corr, undefined, db),
      403,
      "INSUFFICIENT_PERMISSION",
    );

    // Active domain conflict blocks restore -> 409
    const tempDup = await createCompany(
      ownerA,
      createCompanySchema.parse({
        name: "Temp Dup",
        domain: "growth50.io",
      }),
      corr,
      undefined,
      db,
    );
    await expectAppError(
      restoreCompany(ownerA, rep1Co.id, corr, undefined, db),
      409,
      "COMPANY_DOMAIN_EXISTS",
    );

    // Delete conflicting row and restore successfully
    await deleteCompany(ownerA, tempDup.id, corr, undefined, db);
    const restored = await restoreCompany(ownerA, rep1Co.id, corr, undefined, db);
    expect(restored.deletedAt).toBeNull();

    // Verify audit events were recorded atomically for all lifecycle actions
    const logs = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.entityType, "company"),
          eq(auditLogs.entityId, rep1Co.id),
        ),
      );
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("company.created");
    expect(actions).toContain("company.deleted");
    expect(actions).toContain("company.restored");
  });

  it("enforces max 50 active custom fields per entity limit", async () => {
    const corr = randomUUID();
    const tenantLimitId = (
      await db
        .insert(tenants)
        .values({ name: "Limit Co", slug: `limit-${randomUUID()}` })
        .returning()
    )[0]!.id;
    const u = (
      await db
        .insert(user)
        .values({
          id: randomUUID(),
          name: "Limit Owner",
          email: `limit-${randomUUID()}@example.test`,
          emailVerified: true,
        })
        .returning()
    )[0]!;
    const m = (
      await db
        .insert(memberships)
        .values({
          tenantId: tenantLimitId,
          userId: u.id,
          role: "OWNER",
          status: "ACTIVE",
        })
        .returning()
    )[0]!;
    const actor = makeActor({
      tenantId: tenantLimitId,
      userId: u.id,
      membershipId: m.id,
      role: "OWNER",
      teamId: null,
      name: u.name,
    });

    for (let i = 0; i < 50; i += 1) {
      await createCustomField(
        actor,
        createCustomFieldSchema.parse({
          entityType: "lead",
          fieldKey: `field_${i}`,
          label: `Field ${i}`,
          fieldType: "text",
        }),
        corr,
        undefined,
        db,
      );
    }

    await expectAppError(
      createCustomField(
        actor,
        createCustomFieldSchema.parse({
          entityType: "lead",
          fieldKey: "field_50",
          label: "Overflow",
          fieldType: "text",
        }),
        corr,
        undefined,
        db,
      ),
      409,
      "LIMIT_EXCEEDED",
    );
  });

  it("supports exact ?domain= and ?email= duplicate lookups, company archive counts, and custom field usageCount", async () => {
    const corr = randomUUID();

    // Seed company with custom field + linked contact, deal, and activity
    const cfKey = `dup_tag_${randomUUID().replace(/-/g, "").slice(0, 6)}`;
    const cfDef = await createCustomField(
      ownerA,
      createCustomFieldSchema.parse({
        entityType: "company",
        fieldKey: cfKey,
        label: "Dup Tag",
        fieldType: "text",
      }),
      corr,
      undefined,
      db,
    );

    const co = await createCompany(
      repAlpha1,
      createCompanySchema.parse({
        name: "Lookup Corp",
        domain: "lookup-corp.example",
        customFields: { [cfKey]: "yes" },
      }),
      corr,
      undefined,
      db,
    );

    await db.insert(contacts).values({
      tenantId: tenantAId,
      companyId: co.id,
      firstName: "Ada",
      lastName: "Lookup",
      email: "ada@lookup-corp.example",
      ownerUserId: repAlpha1.userId,
      teamId: teamAlphaId,
      createdByUserId: repAlpha1.userId,
    });

    const [pipe] = await db
      .insert(pipelines)
      .values({
        tenantId: tenantAId,
        name: `Lookup Pipe ${randomUUID()}`,
        isDefault: false,
        currency: "USD",
        createdByUserId: ownerA.userId,
      })
      .returning();
    const [stage] = await db
      .insert(pipelineStages)
      .values({
        tenantId: tenantAId,
        pipelineId: pipe!.id,
        name: "Open",
        sortOrder: 0,
        probability: 20,
      })
      .returning();
    await db.insert(deals).values({
      tenantId: tenantAId,
      pipelineId: pipe!.id,
      stageId: stage!.id,
      companyId: co.id,
      title: "Lookup Deal",
      valueCents: 100_000,
      currency: "USD",
      status: "open",
      ownerUserId: repAlpha1.userId,
      teamId: teamAlphaId,
      createdByUserId: repAlpha1.userId,
    });
    await db.insert(activities).values({
      tenantId: tenantAId,
      activityType: "note",
      subject: "Lookup Note",
      companyId: co.id,
      actorUserId: repAlpha1.userId,
      teamId: teamAlphaId,
    });

    // Exact ?domain= lookup (normalized & scoped)
    const domainHits = await listCompanies(
      repAlpha1,
      listCompaniesQuerySchema.parse({ domain: "https://WWW.LOOKUP-CORP.EXAMPLE/" }),
      db,
    );
    expect(domainHits.items.map((c) => c.id)).toEqual([co.id]);
    // Sibling rep does not see repAlpha1's company
    const siblingDomainHits = await listCompanies(
      repAlpha2,
      listCompaniesQuerySchema.parse({ domain: "lookup-corp.example" }),
      db,
    );
    expect(siblingDomainHits.items).toEqual([]);

    // Exact ?email= lookup (normalized & scoped)
    const emailHits = await listContacts(
      repAlpha1,
      listContactsQuerySchema.parse({ email: "ADA@LOOKUP-CORP.EXAMPLE" }),
      db,
    );
    expect(emailHits.items.map((c) => c.email)).toEqual(["ada@lookup-corp.example"]);
    const siblingEmailHits = await listContacts(
      repAlpha2,
      listContactsQuerySchema.parse({ email: "ada@lookup-corp.example" }),
      db,
    );
    expect(siblingEmailHits.items).toEqual([]);

    // Archive consequence counts on single GET /companies/[companyId]
    const detail = await getCompanyById(ownerA, co.id, db);
    expect(detail.contactCount).toBe(1);
    expect(detail.dealCount).toBe(1);
    expect(detail.activityCount).toBe(1);

    // Custom field usageCount reflects non-deleted company containing field_key
    const fieldsBefore = await listCustomFields(
      ownerA,
      listCustomFieldsQuerySchema.parse({ entityType: "company" }),
      db,
    );
    expect(fieldsBefore.find((f) => f.id === cfDef.id)?.usageCount).toBe(1);

    // Deleting the company drops usageCount back to 0
    await deleteCompany(ownerA, co.id, corr, undefined, db);
    const fieldsAfter = await listCustomFields(
      ownerA,
      listCustomFieldsQuerySchema.parse({ entityType: "company" }),
      db,
    );
    expect(fieldsAfter.find((f) => f.id === cfDef.id)?.usageCount).toBe(0);
  });
});
