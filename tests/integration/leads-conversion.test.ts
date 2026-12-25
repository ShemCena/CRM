import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createLocalSqliteDb,
  type Database,
  type LocalSqliteHandle,
} from "@/db";
import {
  auditLogs,
  companies,
  contacts,
  deals,
  idempotencyKeys,
  leads,
  memberships,
  pipelines,
  pipelineStages,
  teams,
  tenants,
  user,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import { hasPermission } from "@/modules/auth-rbac/permissions";
import { createCompany } from "@/modules/companies/service";
import {
  createContactSchema,
  listContactsQuerySchema,
  updateContactSchema,
} from "@/modules/contacts/dto";
import {
  createContact,
  deleteContact,
  getContactById,
  getContactsSummary,
  listContacts,
  restoreContact,
  updateContact,
} from "@/modules/contacts/service";
import { createCustomField } from "@/modules/custom-fields/service";
import { clearCustomFieldsSchemaCache } from "@/modules/custom-fields/validator";
import {
  convertLeadSchema,
  createLeadSchema,
  listLeadsQuerySchema,
  type LeadConversionResultDto,
  updateLeadSchema,
} from "@/modules/leads/dto";
import {
  convertLead,
  createLead,
  deleteLead,
  getLeadById,
  getLeadsSummary,
  listLeads,
  parseIdempotencyKeyHeader,
  restoreLead,
  updateLead,
} from "@/modules/leads/service";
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

function expectSyncAppError(
  fn: () => unknown,
  expectedStatus: number,
  expectedCode?: string,
): AppError {
  try {
    fn();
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

describe("contacts, leads & atomic idempotent conversion integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;

  let tenantAId: string;
  let tenantBId: string;
  let teamAlphaId: string;
  let teamBetaId: string;
  let teamBId: string;
  let pipelineAId: string;
  let stageOpenAId: string;

  let ownerA: TenantActor;
  let managerAlpha: TenantActor;
  let repAlpha1: TenantActor;
  let repAlpha2: TenantActor;
  let repBeta: TenantActor;
  let viewerA: TenantActor;
  let integrationAlpha: TenantActor;
  let ownerB: TenantActor;

  const secretEmails = new Set<string>();
  const secretPhones = new Set<string>();

  function trackPii(email?: string | null, phone?: string | null): void {
    if (email) secretEmails.add(email.trim().toLowerCase());
    if (phone) secretPhones.add(phone.trim());
  }

  beforeAll(async () => {
    process.env.AUDIT_IP_SALT = "test-salt-leads-conv-1234567890";
    clearCustomFieldsSchemaCache();
    handle = createLocalSqliteDb(":memory:");
    runMigrations(handle.client);
    db = handle.db;

    const users = Array.from({ length: 8 }, (_, idx) => ({
      id: randomUUID(),
      name: `S3 User ${idx}`,
      email: `s3-user-${idx}-${randomUUID()}@example.test`,
      emailVerified: true,
    }));
    await db.insert(user).values(users);

    const [tA] = await db
      .insert(tenants)
      .values({
        name: "Tenant A",
        slug: `s3-tenant-a-${randomUUID()}`,
        defaultCurrency: "USD",
      })
      .returning();
    const [tB] = await db
      .insert(tenants)
      .values({
        name: "Tenant B",
        slug: `s3-tenant-b-${randomUUID()}`,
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
        .values({ tenantId, userId: u.id, role, teamId, status: "ACTIVE" })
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
    managerAlpha = await seedMember(tenantAId, users[1]!, "MANAGER", teamAlphaId);
    repAlpha1 = await seedMember(tenantAId, users[2]!, "REP", teamAlphaId);
    repAlpha2 = await seedMember(tenantAId, users[3]!, "REP", teamAlphaId);
    repBeta = await seedMember(tenantAId, users[4]!, "REP", teamBetaId);
    viewerA = await seedMember(tenantAId, users[5]!, "VIEWER", null);
    integrationAlpha = await seedMember(
      tenantAId,
      users[6]!,
      "INTEGRATION",
      teamAlphaId,
    );
    ownerB = await seedMember(tenantBId, users[7]!, "OWNER", teamBId);

    const [pipeline] = await db
      .insert(pipelines)
      .values({
        tenantId: tenantAId,
        name: "Default Sales",
        isDefault: true,
        currency: "USD",
        createdByUserId: ownerA.userId,
      })
      .returning();
    if (!pipeline) throw new Error("Failed to seed pipeline");
    pipelineAId = pipeline.id;

    const [stageOpen] = await db
      .insert(pipelineStages)
      .values({
        tenantId: tenantAId,
        pipelineId: pipelineAId,
        name: "Qualified",
        sortOrder: 0,
        probability: 25,
        isWon: false,
        isLost: false,
        color: "blue",
      })
      .returning();
    if (!stageOpen) throw new Error("Failed to seed stage");
    stageOpenAId = stageOpen.id;
  });

  afterAll(() => {
    handle?.close();
  });

  it("enforces Idempotency-Key header validation", () => {
    expectSyncAppError(() => parseIdempotencyKeyHeader(null), 400, "IDEMPOTENCY_KEY_REQUIRED");
    expectSyncAppError(() => parseIdempotencyKeyHeader("short"), 400, "IDEMPOTENCY_KEY_REQUIRED");
    expectSyncAppError(
      () => parseIdempotencyKeyHeader("x".repeat(129)),
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
    );
    expect(parseIdempotencyKeyHeader("  valid-key-12345  ")).toBe("valid-key-12345");
  });

  it("supports contacts CRUD, email normalization/dedupe, company scoping, cf filter, LIKE escape, and soft-delete/restore", async () => {
    await createCustomField(
      ownerA,
      {
        entityType: "contact",
        fieldKey: "persona",
        label: "Persona",
        description: "",
        fieldType: "select",
        isRequired: false,
        options: [
          { value: "cfo", label: "CFO" },
          { value: "cto", label: "CTO" },
        ],
        defaultValue: null,
        sortOrder: 0,
      },
      randomUUID(),
      undefined,
      db,
    );

    const companyAlpha = await createCompany(
      repAlpha1,
      { name: "Acme Alpha", domain: "acme-alpha.test" },
      randomUUID(),
      undefined,
      db,
    );
    const companyBeta = await createCompany(
      repBeta,
      { name: "Beta Corp", domain: "beta-corp.test" },
      randomUUID(),
      undefined,
      db,
    );
    const companyTenantB = await createCompany(
      ownerB,
      { name: "Tenant B Co", domain: "tenant-b.test" },
      randomUUID(),
      undefined,
      db,
    );

    // Out-of-scope and cross-tenant company links return 404
    await expectAppError(
      createContact(
        repAlpha1,
        createContactSchema.parse({
          firstName: "Blocked",
          companyId: companyBeta.id,
        }),
        randomUUID(),
        undefined,
        db,
      ),
      404,
      "COMPANY_NOT_FOUND",
    );
    await expectAppError(
      createContact(
        repAlpha1,
        createContactSchema.parse({
          firstName: "CrossTenant",
          companyId: companyTenantB.id,
        }),
        randomUUID(),
        undefined,
        db,
      ),
      404,
      "COMPANY_NOT_FOUND",
    );

    // Unpaired external key fails DTO validation
    expect(
      createContactSchema.safeParse({
        firstName: "BadExt",
        externalSource: "hubspot",
      }).success,
    ).toBe(false);

    const rawEmail = "  Jane.Doe@Acme-Alpha.TEST  ";
    const phone = "+1-415-555-0199";
    trackPii(rawEmail, phone);

    const created = await createContact(
      repAlpha1,
      createContactSchema.parse({
        companyId: companyAlpha.id,
        firstName: "Jane",
        lastName: "Doe_100%",
        email: rawEmail,
        phone,
        jobTitle: "VP Finance",
        lifecycleStatus: "sql",
        customFields: { persona: "cfo" },
        externalSource: "fintech",
        externalId: "cnt_001",
      }),
      randomUUID(),
      undefined,
      db,
    );
    expect(created.email).toBe("jane.doe@acme-alpha.test");
    expect(created.companyName).toBe("Acme Alpha");
    expect(created.customFields).toEqual({ persona: "cfo" });

    // Case-insensitive email dedupe -> 409
    await expectAppError(
      createContact(
        ownerA,
        createContactSchema.parse({
          firstName: "Dup",
          email: "JANE.DOE@ACME-ALPHA.TEST",
        }),
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "CONTACT_EMAIL_EXISTS",
    );

    // External key dedupe -> 409
    await expectAppError(
      createContact(
        ownerA,
        createContactSchema.parse({
          firstName: "DupExt",
          externalSource: "fintech",
          externalId: "cnt_001",
        }),
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "CONTACT_EXTERNAL_KEY_EXISTS",
    );

    // LIKE escaping: '%' and '_' match literally
    const wildcardHit = await listContacts(
      repAlpha1,
      listContactsQuerySchema.parse({ q: "Doe_100%" }),
      db,
    );
    expect(wildcardHit.items.map((c) => c.id)).toEqual([created.id]);

    const wildcardMiss = await listContacts(
      repAlpha1,
      listContactsQuerySchema.parse({ q: "DoeX100Y" }),
      db,
    );
    expect(wildcardMiss.items).toHaveLength(0);

    // Allowlisted cf filter works; unknown key fails 400
    const cfHit = await listContacts(
      repAlpha1,
      listContactsQuerySchema.parse({ cf: { persona: "cfo" } }),
      db,
    );
    expect(cfHit.items.map((c) => c.id)).toEqual([created.id]);

    await expectAppError(
      listContacts(
        repAlpha1,
        listContactsQuerySchema.parse({ cf: { bogus_field: "x" } }),
        db,
      ),
      400,
      "VALIDATION_ERROR",
    );

    // Update contact
    const updated = await updateContact(
      repAlpha1,
      created.id,
      updateContactSchema.parse({ lifecycleStatus: "customer", jobTitle: "CFO" }),
      randomUUID(),
      undefined,
      db,
    );
    expect(updated.lifecycleStatus).toBe("customer");
    expect(updated.jobTitle).toBe("CFO");

    // Summary scoped to caller
    const summary = await getContactsSummary(repAlpha1, db);
    expect(summary.cards).toHaveLength(4);
    expect(summary.cards.find((c) => c.key === "customers")?.value).toBe(1);
    expect(summary.cards.find((c) => c.key === "total")?.value).toBe(1);

    // Soft-delete by manager, restore denied to manager, allowed to owner
    await deleteContact(managerAlpha, created.id, randomUUID(), undefined, db);
    await expectAppError(getContactById(repAlpha1, created.id, db), 404);
    await expectAppError(
      restoreContact(managerAlpha, created.id, randomUUID(), undefined, db),
      403,
      "INSUFFICIENT_PERMISSION",
    );
    const restored = await restoreContact(
      ownerA,
      created.id,
      randomUUID(),
      undefined,
      db,
    );
    expect(restored.deletedAt).toBeNull();
    expect(restored.id).toBe(created.id);
  });

  it("supports leads CRUD, multi-currency summary, and rejects edits on converted leads", async () => {
    const emailUsd = "lead.usd@example.test";
    const phoneUsd = "+1-212-555-0101";
    trackPii(emailUsd, phoneUsd);

    const leadUsd = await createLead(
      repAlpha1,
      createLeadSchema.parse({
        firstName: "Alice",
        lastName: "Prospect",
        email: emailUsd,
        phone: phoneUsd,
        companyName: "USD Corp",
        companyDomain: "usd-corp.test",
        estimatedValueCents: 250_000,
        currency: "USD",
        status: "qualified",
        source: "inbound_web",
      }),
      randomUUID(),
      undefined,
      db,
    );
    const leadEur = await createLead(
      repAlpha1,
      createLeadSchema.parse({
        firstName: "Bob",
        lastName: "Euro",
        companyName: "EUR GmbH",
        estimatedValueCents: 100_000,
        currency: "EUR",
        status: "working",
      }),
      randomUUID(),
      undefined,
      db,
    );

    const summary = await getLeadsSummary(repAlpha1, db);
    expect(summary.cards).toHaveLength(4);
    expect(summary.valueByCurrency).toEqual(
      expect.arrayContaining([
        { currency: "USD", totalCents: 250_000, leadCount: 1 },
        { currency: "EUR", totalCents: 100_000, leadCount: 1 },
      ]),
    );
    expect(summary.cards.find((c) => c.key === "estimated_value")?.currency).toBe(
      "USD",
    );
    expect(summary.cards.find((c) => c.key === "estimated_value")?.value).toBe(
      250_000,
    );

    // Disqualify and reopen clears disqualifiedReason
    await updateLead(
      repAlpha1,
      leadEur.id,
      updateLeadSchema.parse({
        status: "disqualified",
        disqualifiedReason: "No budget",
      }),
      randomUUID(),
      undefined,
      db,
    );
    await expectAppError(
      convertLead(
        repAlpha1,
        leadEur.id,
        convertLeadSchema.parse({}),
        "disq-lead-key-0001",
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "LEAD_DISQUALIFIED",
    );
    const reopened = await updateLead(
      repAlpha1,
      leadEur.id,
      updateLeadSchema.parse({ status: "working" }),
      randomUUID(),
      undefined,
      db,
    );
    expect(reopened.disqualifiedReason).toBeNull();

    // Soft-delete & restore
    await deleteLead(managerAlpha, leadEur.id, randomUUID(), undefined, db);
    await expectAppError(getLeadById(repAlpha1, leadEur.id, db), 404);
    const restoredEur = await restoreLead(
      ownerA,
      leadEur.id,
      randomUUID(),
      undefined,
      db,
    );
    expect(restoredEur.deletedAt).toBeNull();

    // Verify leadUsd is still accessible
    const listed = await listLeads(
      repAlpha1,
      listLeadsQuerySchema.parse({ status: "qualified" }),
      db,
    );
    expect(listed.items.some((l) => l.id === leadUsd.id)).toBe(true);
  });

  it("converts leads atomically with idempotent replay, hash mismatch 409, cross-rep replay isolation, and deal creation", async () => {
    const email = "founder@nova-fin.test";
    const phone = "+1-650-555-0142";
    trackPii(email, phone);

    const lead = await createLead(
      repAlpha1,
      createLeadSchema.parse({
        firstName: "Clara",
        lastName: "Founder",
        email,
        phone,
        companyName: "Nova Fin",
        companyDomain: "https://www.nova-fin.test/about",
        jobTitle: "CEO",
        estimatedValueCents: 1_200_000,
        currency: "USD",
        status: "qualified",
      }),
      randomUUID(),
      undefined,
      db,
    );

    const convertPayload = convertLeadSchema.parse({
      createCompany: true,
      createDeal: true,
      deal: {
        title: "Nova Fin Annual",
        expectedCloseDate: "2027-03-31",
      },
    });
    const idemKey = "conv-nova-fin-key-0001";

    // First invalid attempt with bad pipelineId must rollback atomically
    await expectAppError(
      convertLead(
        repAlpha1,
        lead.id,
        convertLeadSchema.parse({
          createCompany: true,
          createDeal: true,
          deal: { pipelineId: randomUUID() },
        }),
        "conv-rollback-key-0001",
        randomUUID(),
        undefined,
        db,
      ),
      404,
      "PIPELINE_NOT_FOUND",
    );
    const [rolledBackCompany] = await db
      .select()
      .from(companies)
      .where(
        and(eq(companies.tenantId, tenantAId), eq(companies.domain, "nova-fin.test")),
      );
    expect(rolledBackCompany).toBeUndefined();
    const [rolledBackContact] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenantAId), eq(contacts.email, email)));
    expect(rolledBackContact).toBeUndefined();
    const [rolledBackKey] = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.tenantId, tenantAId),
          eq(idempotencyKeys.idempotencyKey, "conv-rollback-key-0001"),
        ),
      );
    expect(rolledBackKey).toBeUndefined();

    // Real atomic conversion
    const first = await convertLead(
      repAlpha1,
      lead.id,
      convertPayload,
      idemKey,
      randomUUID(),
      undefined,
      db,
    );
    expect(first.replayed).toBe(false);
    expect(first.status).toBe(200);
    const data = first.body.data as LeadConversionResultDto;
    expect(data.lead.status).toBe("converted");
    expect(data.company?.domain).toBe("nova-fin.test");
    expect(data.contact.email).toBe(email);
    expect(data.contact.companyId).toBe(data.company?.id);
    expect(data.contact.lifecycleStatus).toBe("opportunity");
    expect(data.deal?.pipelineId).toBe(pipelineAId);
    expect(data.deal?.stageId).toBe(stageOpenAId);
    expect(data.deal?.valueCents).toBe(1_200_000);
    expect(data.deal?.primaryContactId).toBe(data.contact.id);
    expect(data.deal?.companyId).toBe(data.company?.id);
    expect(data.dealId).toBe(data.deal?.id);
    expect(data.reusedCompany).toBe(false);
    expect(data.reusedContact).toBe(false);

    // Editing a converted lead -> 409
    await expectAppError(
      updateLead(
        repAlpha1,
        lead.id,
        updateLeadSchema.parse({ jobTitle: "Board Member" }),
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "LEAD_ALREADY_CONVERTED",
    );

    // Idempotent replay with same key & same payload
    const replay = await convertLead(
      repAlpha1,
      lead.id,
      convertPayload,
      idemKey,
      randomUUID(),
      undefined,
      db,
    );
    expect(replay.replayed).toBe(true);
    expect(replay.body).toEqual(first.body);

    // Same key + different request payload -> 409 IDEMPOTENCY_KEY_REUSED
    await expectAppError(
      convertLead(
        repAlpha1,
        lead.id,
        convertLeadSchema.parse({ createCompany: false, createDeal: false }),
        idemKey,
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "IDEMPOTENCY_KEY_REUSED",
    );

    // Different key on already converted lead -> 409 LEAD_ALREADY_CONVERTED
    await expectAppError(
      convertLead(
        repAlpha1,
        lead.id,
        convertPayload,
        "conv-nova-fin-key-0002",
        randomUUID(),
        undefined,
        db,
      ),
      409,
      "LEAD_ALREADY_CONVERTED",
    );

    // Cross-rep replay isolation: REP 2 cannot leak REP 1's cached replay
    await expectAppError(
      convertLead(
        repAlpha2,
        lead.id,
        convertPayload,
        idemKey,
        randomUUID(),
        undefined,
        db,
      ),
      404,
      "LEAD_NOT_FOUND",
    );

    // Reuses existing active company by lower(domain) & contact by lower(email)
    const unlinkedEmail = "existing.unlinked@nova-fin.test";
    trackPii(unlinkedEmail, null);
    const preExistingContact = await createContact(
      repAlpha1,
      createContactSchema.parse({
        firstName: "Existing",
        lastName: "Person",
        email: unlinkedEmail,
      }),
      randomUUID(),
      undefined,
      db,
    );
    expect(preExistingContact.companyId).toBeNull();

    const dupLead = await createLead(
      repAlpha1,
      createLeadSchema.parse({
        firstName: "Existing",
        lastName: "Person",
        email: unlinkedEmail.toUpperCase(),
        companyName: "Nova Fin Inc",
        companyDomain: "NOVA-FIN.TEST",
      }),
      randomUUID(),
      undefined,
      db,
    );
    const reusedRes = await convertLead(
      repAlpha1,
      dupLead.id,
      convertLeadSchema.parse({ createCompany: true, createDeal: false }),
      "conv-reuse-key-0001",
      randomUUID(),
      undefined,
      db,
    );
    const reusedData = reusedRes.body.data as LeadConversionResultDto;
    expect(reusedData.reusedCompany).toBe(true);
    expect(reusedData.reusedContact).toBe(true);
    expect(reusedData.company?.id).toBe(data.company?.id);
    expect(reusedData.contact.id).toBe(preExistingContact.id);
    expect(reusedData.contact.companyId).toBe(data.company?.id);

    // Verify deal row exists in DB
    const [dealRow] = await db
      .select()
      .from(deals)
      .where(and(eq(deals.tenantId, tenantAId), eq(deals.id, data.deal!.id)));
    expect(dealRow).toBeDefined();
    const [leadRow] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, tenantAId), eq(leads.id, lead.id)));
    expect(leadRow?.convertedDealId).toBe(data.deal!.id);
  });

  it("enforces REP, MANAGER, VIEWER, INTEGRATION scoping and cross-tenant 404", async () => {
    const betaLead = await createLead(
      repBeta,
      createLeadSchema.parse({
        firstName: "Beta",
        lastName: "Lead",
        companyName: "Beta Only",
      }),
      randomUUID(),
      undefined,
      db,
    );
    const alphaLead = await createLead(
      repAlpha1,
      createLeadSchema.parse({
        firstName: "Alpha",
        lastName: "Lead",
        companyName: "Alpha Only",
      }),
      randomUUID(),
      undefined,
      db,
    );

    // REP cannot access another rep's lead in same or other team
    await expectAppError(getLeadById(repAlpha2, alphaLead.id, db), 404);
    await expectAppError(getLeadById(repAlpha1, betaLead.id, db), 404);

    // MANAGER sees Alpha team but not Beta team
    expect((await getLeadById(managerAlpha, alphaLead.id, db)).id).toBe(
      alphaLead.id,
    );
    await expectAppError(getLeadById(managerAlpha, betaLead.id, db), 404);

    // INTEGRATION sees Alpha team read-only, denied write/delete
    const intList = await listLeads(
      integrationAlpha,
      listLeadsQuerySchema.parse({}),
      db,
    );
    expect(intList.items.some((l) => l.id === alphaLead.id)).toBe(true);
    expect(intList.items.some((l) => l.id === betaLead.id)).toBe(false);
    expect(hasPermission(integrationAlpha.role, "crm:read")).toBe(true);
    expect(hasPermission(integrationAlpha.role, "crm:write")).toBe(false);
    expect(hasPermission(integrationAlpha.role, "crm:delete")).toBe(false);

    // VIEWER sees all tenant records read-only, denied write/delete
    const viewerList = await listLeads(
      viewerA,
      listLeadsQuerySchema.parse({}),
      db,
    );
    expect(viewerList.items.some((l) => l.id === alphaLead.id)).toBe(true);
    expect(viewerList.items.some((l) => l.id === betaLead.id)).toBe(true);
    expect(hasPermission(viewerA.role, "crm:read")).toBe(true);
    expect(hasPermission(viewerA.role, "crm:write")).toBe(false);
    expect(hasPermission(viewerA.role, "crm:delete")).toBe(false);

    // Cross-tenant 404
    await expectAppError(getLeadById(ownerB, alphaLead.id, db), 404);
    await expectAppError(
      convertLead(
        ownerB,
        alphaLead.id,
        convertLeadSchema.parse({}),
        "cross-tenant-key-0001",
        randomUUID(),
        undefined,
        db,
      ),
      404,
    );
  });

  it("writes zero raw emails or phones into audit_logs.diff_summary", async () => {
    expect(secretEmails.size).toBeGreaterThan(0);
    expect(secretPhones.size).toBeGreaterThan(0);

    const logs = await db
      .select({
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        diffSummary: auditLogs.diffSummary,
      })
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, tenantAId));

    const crmLogs = logs.filter(
      (l) =>
        l.entityType === "contact" ||
        l.entityType === "lead" ||
        l.entityType === "company",
    );
    expect(crmLogs.length).toBeGreaterThan(0);

    for (const log of crmLogs) {
      const serialized = JSON.stringify(log.diffSummary).toLowerCase();
      for (const email of secretEmails) {
        expect(serialized).not.toContain(email);
      }
      for (const phone of secretPhones) {
        expect(serialized).not.toContain(phone.toLowerCase());
      }
    }
  });
});
