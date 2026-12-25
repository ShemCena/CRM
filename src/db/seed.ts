import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { hashPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import { closeLocalDb, getDb } from "@/db";
import {
  account,
  activities,
  auditLogs,
  companies,
  contacts,
  customFieldDefinitions,
  deals,
  leads,
  memberships,
  pipelines,
  pipelineStages,
  tasks,
  teams,
  tenants,
  user,
  type ActivityType,
  type ContactLifecycleStatus,
  type CustomFieldEntity,
  type CustomFieldOption,
  type CustomFieldType,
  type DealStatus,
  type LeadStatus,
  type TaskPriority,
  type TaskStatus,
  type WorkspaceRole,
} from "@/db/schema";
import { logger } from "@/lib/logger";

const DAY_MS = 24 * 60 * 60 * 1000;

function seedUuid(key: string): string {
  const hex = createHash("sha256")
    .update(`autoapply-seed:${key}`)
    .digest("hex");
  const variantNibble = ((parseInt(hex[16] ?? "8", 16) & 0x3) | 0x8).toString(
    16,
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variantNibble}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

interface SeedTenantFixture {
  name: string;
  slug: string;
  defaultCurrency: string;
  teams: Array<{ name: string; description: string }>;
}

const TENANT_FIXTURES: readonly SeedTenantFixture[] = [
  {
    name: "Acme Corp",
    slug: "acme-corp",
    defaultCurrency: "USD",
    teams: [
      { name: "Sales", description: "Inbound and outbound commercial team" },
      { name: "Enterprise", description: "Strategic multi-year accounts" },
    ],
  },
  {
    name: "Globex Inc",
    slug: "globex-inc",
    defaultCurrency: "EUR",
    teams: [{ name: "Core", description: "Primary revenue operations team" }],
  },
];

interface SyntheticMemberFixture {
  key: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  teamName: string;
}

const ACME_SYNTHETIC_MEMBERS: readonly SyntheticMemberFixture[] = [
  {
    key: "acme:member:maya-chen",
    name: "Maya Chen",
    email: "maya.chen@acme-corp.internal",
    role: "MANAGER",
    teamName: "Enterprise",
  },
  {
    key: "acme:member:devon-brooks",
    name: "Devon Brooks",
    email: "devon.brooks@acme-corp.internal",
    role: "REP",
    teamName: "Sales",
  },
];

interface StageFixture {
  key: string;
  name: string;
  sortOrder: number;
  probability: number;
  isWon: boolean;
  isLost: boolean;
  color: string;
}

const ACME_STAGES: readonly StageFixture[] = [
  {
    key: "lead-in",
    name: "Lead In",
    sortOrder: 0,
    probability: 10,
    isWon: false,
    isLost: false,
    color: "slate",
  },
  {
    key: "qualified",
    name: "Qualified",
    sortOrder: 1,
    probability: 25,
    isWon: false,
    isLost: false,
    color: "blue",
  },
  {
    key: "discovery",
    name: "Discovery",
    sortOrder: 2,
    probability: 45,
    isWon: false,
    isLost: false,
    color: "indigo",
  },
  {
    key: "proposal",
    name: "Proposal",
    sortOrder: 3,
    probability: 70,
    isWon: false,
    isLost: false,
    color: "amber",
  },
  {
    key: "closed-won",
    name: "Closed Won",
    sortOrder: 4,
    probability: 100,
    isWon: true,
    isLost: false,
    color: "emerald",
  },
  {
    key: "closed-lost",
    name: "Closed Lost",
    sortOrder: 5,
    probability: 0,
    isWon: false,
    isLost: true,
    color: "rose",
  },
];

interface CustomFieldFixture {
  entityType: CustomFieldEntity;
  fieldKey: string;
  label: string;
  description: string;
  fieldType: CustomFieldType;
  isRequired: boolean;
  options: CustomFieldOption[];
  defaultValue: unknown;
  sortOrder: number;
}

const ACME_CUSTOM_FIELDS: readonly CustomFieldFixture[] = [
  {
    entityType: "company",
    fieldKey: "account_tier",
    label: "Account Tier",
    description: "Commercial segmentation tier for pricing and SLA",
    fieldType: "select",
    isRequired: false,
    options: [
      { value: "enterprise", label: "Enterprise", color: "blue" },
      { value: "mid_market", label: "Mid-Market", color: "emerald" },
      { value: "smb", label: "SMB", color: "slate" },
    ],
    defaultValue: "mid_market",
    sortOrder: 1,
  },
  {
    entityType: "company",
    fieldKey: "billing_cycle",
    label: "Billing Cycle",
    description: "Preferred contract invoicing cadence",
    fieldType: "select",
    isRequired: false,
    options: [
      { value: "annual", label: "Annual", color: "emerald" },
      { value: "quarterly", label: "Quarterly", color: "amber" },
      { value: "monthly", label: "Monthly", color: "slate" },
    ],
    defaultValue: "annual",
    sortOrder: 2,
  },
  {
    entityType: "company",
    fieldKey: "compliance_soc2",
    label: "SOC 2 Required",
    description: "Requires signed SOC 2 Type II attestation prior to close",
    fieldType: "boolean",
    isRequired: false,
    options: [],
    defaultValue: false,
    sortOrder: 3,
  },
  {
    entityType: "contact",
    fieldKey: "buying_role",
    label: "Buying Role",
    description: "Primary influence role in the procurement committee",
    fieldType: "select",
    isRequired: false,
    options: [
      { value: "economic_buyer", label: "Economic Buyer", color: "blue" },
      { value: "champion", label: "Champion", color: "emerald" },
      { value: "technical_evaluator", label: "Technical Evaluator", color: "indigo" },
      { value: "blocker", label: "Risk / Legal Reviewer", color: "amber" },
    ],
    defaultValue: null,
    sortOrder: 1,
  },
  {
    entityType: "lead",
    fieldKey: "target_go_live",
    label: "Target Go-Live",
    description: "Customer requested production launch date",
    fieldType: "date",
    isRequired: false,
    options: [],
    defaultValue: null,
    sortOrder: 1,
  },
];

function loadLocalEnv(): void {
  if (process.env.NODE_ENV === "production") {
    return;
  }
  const envLocalPath = resolve(process.cwd(), ".env.local");
  if (existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

function readSeedCredentials(): { email: string; password: string } {
  if (process.env.NODE_ENV === "production") {
    throw new Error("db:seed is disabled in production");
  }
  loadLocalEnv();
  const email = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_OWNER_PASSWORD;
  if (!email || !password || password.length < 12) {
    throw new Error(
      "Set SEED_OWNER_EMAIL and SEED_OWNER_PASSWORD (min 12 chars) before running db:seed",
    );
  }
  return { email, password };
}

async function seedAcmeCrm(params: {
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
  tenantId: string;
  ownerUserId: string;
  salesTeamId: string;
  enterpriseTeamId: string;
  nowMs: number;
}): Promise<void> {
  const { tx, tenantId, ownerUserId, salesTeamId, enterpriseTeamId, nowMs } =
    params;

  // 1. Two synthetic ACTIVE members with NO login password (no `account` row).
  const memberIds = new Map<string, string>();
  for (const member of ACME_SYNTHETIC_MEMBERS) {
    const teamId =
      member.teamName === "Enterprise" ? enterpriseTeamId : salesTeamId;
    const deterministicId = seedUuid(member.key);

    await tx
      .insert(user)
      .values({
        id: deterministicId,
        name: member.name,
        email: member.email,
        emailVerified: false,
      })
      .onConflictDoNothing({ target: user.email });

    const [resolved] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, member.email))
      .limit(1);
    if (!resolved) {
      throw new Error(`Failed to resolve synthetic member: ${member.email}`);
    }
    memberIds.set(member.key, resolved.id);

    await tx
      .insert(memberships)
      .values({
        tenantId,
        userId: resolved.id,
        role: member.role,
        teamId,
        status: "ACTIVE",
        themePreference: "system",
      })
      .onConflictDoNothing({
        target: [memberships.tenantId, memberships.userId],
      });
  }

  const mayaId = memberIds.get("acme:member:maya-chen")!;
  const devonId = memberIds.get("acme:member:devon-brooks")!;

  // 2. Default 6-stage Sales Pipeline.
  const pipelineId = seedUuid("acme:pipeline:sales");
  await tx
    .insert(pipelines)
    .values({
      id: pipelineId,
      tenantId,
      name: "Sales Pipeline",
      description: "Primary B2B revenue pipeline from qualification to close",
      isDefault: true,
      currency: "USD",
      createdByUserId: ownerUserId,
    })
    .onConflictDoNothing();

  const [pipelineRow] = await tx
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(
      and(
        eq(pipelines.tenantId, tenantId),
        sql`lower(${pipelines.name}) = 'sales pipeline'`,
      ),
    )
    .limit(1);
  if (!pipelineRow) {
    throw new Error("Failed to resolve Acme Sales Pipeline");
  }

  const stageIds = new Map<string, string>();
  for (const stage of ACME_STAGES) {
    const id = seedUuid(`acme:stage:${stage.key}`);
    await tx
      .insert(pipelineStages)
      .values({
        id,
        tenantId,
        pipelineId: pipelineRow.id,
        name: stage.name,
        sortOrder: stage.sortOrder,
        probability: stage.probability,
        isWon: stage.isWon,
        isLost: stage.isLost,
        color: stage.color,
      })
      .onConflictDoNothing();

    const [stageRow] = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.tenantId, tenantId),
          eq(pipelineStages.pipelineId, pipelineRow.id),
          sql`lower(${pipelineStages.name}) = lower(${stage.name})`,
        ),
      )
      .limit(1);
    if (!stageRow) {
      throw new Error(`Failed to resolve stage: ${stage.name}`);
    }
    stageIds.set(stage.key, stageRow.id);
  }

  // 3. 5 Custom field definitions.
  for (const field of ACME_CUSTOM_FIELDS) {
    await tx
      .insert(customFieldDefinitions)
      .values({
        id: seedUuid(`acme:cf:${field.entityType}:${field.fieldKey}`),
        tenantId,
        entityType: field.entityType,
        fieldKey: field.fieldKey,
        label: field.label,
        description: field.description,
        fieldType: field.fieldType,
        isRequired: field.isRequired,
        options: field.options,
        defaultValue: field.defaultValue,
        sortOrder: field.sortOrder,
        createdByUserId: ownerUserId,
      })
      .onConflictDoNothing();
  }

  // 4. 8 B2B/Fintech Companies.
  const companyFixtures = [
    {
      key: "northstar",
      name: "Northstar Treasury",
      domain: "northstartreasury.com",
      industry: "Treasury Management",
      employeeCount: 240,
      annualRevenueCents: 48_000_000_00,
      websiteUrl: "https://northstartreasury.com",
      ownerUserId: mayaId,
      teamId: enterpriseTeamId,
      customFields: {
        account_tier: "enterprise",
        billing_cycle: "annual",
        compliance_soc2: true,
      },
      externalSource: "fintech",
      externalId: "acct_northstar_01",
    },
    {
      key: "vanguard-ledger",
      name: "Vanguard Ledger Systems",
      domain: "vanguardledger.io",
      industry: "Payments Infrastructure",
      employeeCount: 510,
      annualRevenueCents: 125_000_000_00,
      websiteUrl: "https://vanguardledger.io",
      ownerUserId: mayaId,
      teamId: enterpriseTeamId,
      customFields: {
        account_tier: "enterprise",
        billing_cycle: "annual",
        compliance_soc2: true,
      },
      externalSource: "fintech",
      externalId: "acct_vanguard_02",
    },
    {
      key: "meridian-clearing",
      name: "Meridian Clearing Corp",
      domain: "meridianclearing.com",
      industry: "Clearing & Settlement",
      employeeCount: 1120,
      annualRevenueCents: 310_000_000_00,
      websiteUrl: "https://meridianclearing.com",
      ownerUserId,
      teamId: enterpriseTeamId,
      customFields: {
        account_tier: "enterprise",
        billing_cycle: "annual",
        compliance_soc2: true,
      },
      externalSource: "fintech",
      externalId: "acct_meridian_03",
    },
    {
      key: "helios-payroll",
      name: "Helios Payroll",
      domain: "heliospayroll.com",
      industry: "Embedded Payroll",
      employeeCount: 135,
      annualRevenueCents: 22_000_000_00,
      websiteUrl: "https://heliospayroll.com",
      ownerUserId: devonId,
      teamId: salesTeamId,
      customFields: {
        account_tier: "mid_market",
        billing_cycle: "quarterly",
        compliance_soc2: true,
      },
      externalSource: null,
      externalId: null,
    },
    {
      key: "cobalt-risk",
      name: "Cobalt Risk Analytics",
      domain: "cobaltrisk.ai",
      industry: "Fraud & AML",
      employeeCount: 92,
      annualRevenueCents: 18_500_000_00,
      websiteUrl: "https://cobaltrisk.ai",
      ownerUserId: devonId,
      teamId: salesTeamId,
      customFields: {
        account_tier: "mid_market",
        billing_cycle: "annual",
        compliance_soc2: true,
      },
      externalSource: null,
      externalId: null,
    },
    {
      key: "brampton-cap",
      name: "Brampton Capital Tech",
      domain: "bramptoncap.co",
      industry: "WealthTech",
      employeeCount: 380,
      annualRevenueCents: 76_000_000_00,
      websiteUrl: "https://bramptoncap.co",
      ownerUserId: mayaId,
      teamId: enterpriseTeamId,
      customFields: {
        account_tier: "enterprise",
        billing_cycle: "annual",
        compliance_soc2: false,
      },
      externalSource: null,
      externalId: null,
    },
    {
      key: "kestrel-api",
      name: "Kestrel Banking API",
      domain: "kestrelapi.dev",
      industry: "BaaS Platform",
      employeeCount: 165,
      annualRevenueCents: 34_000_000_00,
      websiteUrl: "https://kestrelapi.dev",
      ownerUserId: devonId,
      teamId: salesTeamId,
      customFields: {
        account_tier: "mid_market",
        billing_cycle: "quarterly",
        compliance_soc2: true,
      },
      externalSource: "fintech",
      externalId: "acct_kestrel_07",
    },
    {
      key: "alder-compliance",
      name: "Alder Compliance Group",
      domain: "aldercompliance.com",
      industry: "RegTech",
      employeeCount: 54,
      annualRevenueCents: 9_800_000_00,
      websiteUrl: "https://aldercompliance.com",
      ownerUserId: devonId,
      teamId: salesTeamId,
      customFields: {
        account_tier: "smb",
        billing_cycle: "monthly",
        compliance_soc2: false,
      },
      externalSource: null,
      externalId: null,
    },
  ];

  const companyIds = new Map<string, string>();
  for (let i = 0; i < companyFixtures.length; i += 1) {
    const c = companyFixtures[i]!;
    const id = seedUuid(`acme:company:${c.key}`);
    companyIds.set(c.key, id);
    const createdAt = new Date(nowMs - (45 - i * 3) * DAY_MS);
    await tx
      .insert(companies)
      .values({
        id,
        tenantId,
        name: c.name,
        domain: c.domain,
        industry: c.industry,
        employeeCount: c.employeeCount,
        annualRevenueCents: c.annualRevenueCents,
        currency: "USD",
        websiteUrl: c.websiteUrl,
        ownerUserId: c.ownerUserId,
        teamId: c.teamId,
        customFields: c.customFields,
        externalSource: c.externalSource,
        externalId: c.externalId,
        createdByUserId: ownerUserId,
        createdAt,
        updatedAt: createdAt,
      })
      .onConflictDoNothing();
  }

  // 5. 16 Contacts (2 per company).
  const contactFixtures: Array<{
    key: string;
    companyKey: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    jobTitle: string;
    lifecycleStatus: ContactLifecycleStatus;
    ownerUserId: string;
    teamId: string;
    buyingRole: string;
  }> = [
    { key: "ns-1", companyKey: "northstar", firstName: "Elena", lastName: "Vance", email: "elena.vance@northstartreasury.com", phone: "+1-415-555-0111", jobTitle: "VP of Finance", lifecycleStatus: "opportunity", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "economic_buyer" },
    { key: "ns-2", companyKey: "northstar", firstName: "Marcus", lastName: "Okafor", email: "marcus.okafor@northstartreasury.com", phone: "+1-415-555-0112", jobTitle: "Director of Treasury Tech", lifecycleStatus: "opportunity", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "champion" },
    { key: "vl-1", companyKey: "vanguard-ledger", firstName: "Priya", lastName: "Nair", email: "priya.nair@vanguardledger.io", phone: "+1-212-555-0121", jobTitle: "Chief Revenue Officer", lifecycleStatus: "customer", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "economic_buyer" },
    { key: "vl-2", companyKey: "vanguard-ledger", firstName: "Daniel", lastName: "Kowalski", email: "daniel.kowalski@vanguardledger.io", phone: "+1-212-555-0122", jobTitle: "Staff Platform Engineer", lifecycleStatus: "customer", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "technical_evaluator" },
    { key: "mc-1", companyKey: "meridian-clearing", firstName: "Claire", lastName: "Harrington", email: "claire.harrington@meridianclearing.com", phone: "+1-312-555-0131", jobTitle: "SVP Operations", lifecycleStatus: "opportunity", ownerUserId, teamId: enterpriseTeamId, buyingRole: "economic_buyer" },
    { key: "mc-2", companyKey: "meridian-clearing", firstName: "Tariq", lastName: "Haddad", email: "tariq.haddad@meridianclearing.com", phone: "+1-312-555-0132", jobTitle: "Security Architect", lifecycleStatus: "sql", ownerUserId, teamId: enterpriseTeamId, buyingRole: "blocker" },
    { key: "hp-1", companyKey: "helios-payroll", firstName: "Hannah", lastName: "Lindqvist", email: "hannah.lindqvist@heliospayroll.com", phone: "+1-512-555-0141", jobTitle: "Head of Partnerships", lifecycleStatus: "opportunity", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "champion" },
    { key: "hp-2", companyKey: "helios-payroll", firstName: "Owen", lastName: "Park", email: "owen.park@heliospayroll.com", phone: "+1-512-555-0142", jobTitle: "CFO", lifecycleStatus: "sql", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "economic_buyer" },
    { key: "cr-1", companyKey: "cobalt-risk", firstName: "Sofia", lastName: "Mendez", email: "sofia.mendez@cobaltrisk.ai", phone: "+1-650-555-0151", jobTitle: "VP Product", lifecycleStatus: "mql", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "champion" },
    { key: "cr-2", companyKey: "cobalt-risk", firstName: "Liam", lastName: "O'Connor", email: "liam.oconnor@cobaltrisk.ai", phone: "+1-650-555-0152", jobTitle: "Head of Compliance", lifecycleStatus: "lead", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "blocker" },
    { key: "bc-1", companyKey: "brampton-cap", firstName: "Nadia", lastName: "Khoury", email: "nadia.khoury@bramptoncap.co", phone: "+1-646-555-0161", jobTitle: "Managing Director", lifecycleStatus: "opportunity", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "economic_buyer" },
    { key: "bc-2", companyKey: "brampton-cap", firstName: "Victor", lastName: "Tan", email: "victor.tan@bramptoncap.co", phone: "+1-646-555-0162", jobTitle: "VP Engineering", lifecycleStatus: "sql", ownerUserId: mayaId, teamId: enterpriseTeamId, buyingRole: "technical_evaluator" },
    { key: "ka-1", companyKey: "kestrel-api", firstName: "Zoe", lastName: "Patel", email: "zoe.patel@kestrelapi.dev", phone: "+1-404-555-0171", jobTitle: "Head of Developer Experience", lifecycleStatus: "sql", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "technical_evaluator" },
    { key: "ka-2", companyKey: "kestrel-api", firstName: "Noah", lastName: "Reyes", email: "noah.reyes@kestrelapi.dev", phone: "+1-404-555-0172", jobTitle: "COO", lifecycleStatus: "opportunity", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "economic_buyer" },
    { key: "ac-1", companyKey: "alder-compliance", firstName: "Grace", lastName: "Kim", email: "grace.kim@aldercompliance.com", phone: "+1-206-555-0181", jobTitle: "Founder & CEO", lifecycleStatus: "customer", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "economic_buyer" },
    { key: "ac-2", companyKey: "alder-compliance", firstName: "Ben", lastName: "Carter", email: "ben.carter@aldercompliance.com", phone: "+1-206-555-0182", jobTitle: "Ops Lead", lifecycleStatus: "churned", ownerUserId: devonId, teamId: salesTeamId, buyingRole: "champion" },
  ];

  const contactIds = new Map<string, string>();
  for (let i = 0; i < contactFixtures.length; i += 1) {
    const ct = contactFixtures[i]!;
    const id = seedUuid(`acme:contact:${ct.key}`);
    contactIds.set(ct.key, id);
    const createdAt = new Date(nowMs - (40 - i * 2) * DAY_MS);
    await tx
      .insert(contacts)
      .values({
        id,
        tenantId,
        companyId: companyIds.get(ct.companyKey)!,
        firstName: ct.firstName,
        lastName: ct.lastName,
        email: ct.email,
        phone: ct.phone,
        jobTitle: ct.jobTitle,
        lifecycleStatus: ct.lifecycleStatus,
        ownerUserId: ct.ownerUserId,
        teamId: ct.teamId,
        customFields: { buying_role: ct.buyingRole },
        createdByUserId: ownerUserId,
        createdAt,
        updatedAt: createdAt,
      })
      .onConflictDoNothing();
  }

  // 6. 12 Deals — including 3 open deals stalled with stage_entered_at 18, 24, and 33 days ago.
  const dealFixtures: Array<{
    key: string;
    title: string;
    stageKey: string;
    companyKey: string;
    contactKey: string;
    valueCents: number;
    status: DealStatus;
    position: number;
    stageEnteredDaysAgo: number;
    closeOffsetDays: number;
    closedDaysAgo?: number;
    lostReason?: string;
    ownerUserId: string;
    teamId: string;
  }> = [
    { key: "northstar-core", title: "Northstar Treasury Platform Rollout", stageKey: "proposal", companyKey: "northstar", contactKey: "ns-1", valueCents: 185_000_00, status: "open", position: 0, stageEnteredDaysAgo: 33, closeOffsetDays: 14, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "meridian-settlement", title: "Meridian Real-Time Settlement Hub", stageKey: "discovery", companyKey: "meridian-clearing", contactKey: "mc-1", valueCents: 420_000_00, status: "open", position: 0, stageEnteredDaysAgo: 24, closeOffsetDays: 35, ownerUserId, teamId: enterpriseTeamId },
    { key: "brampton-wealth", title: "Brampton Advisor CRM Consolidation", stageKey: "qualified", companyKey: "brampton-cap", contactKey: "bc-1", valueCents: 140_000_00, status: "open", position: 0, stageEnteredDaysAgo: 18, closeOffsetDays: 42, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "helios-embedded", title: "Helios Payroll Partner Integration", stageKey: "proposal", companyKey: "helios-payroll", contactKey: "hp-1", valueCents: 68_000_00, status: "open", position: 1, stageEnteredDaysAgo: 6, closeOffsetDays: 10, ownerUserId: devonId, teamId: salesTeamId },
    { key: "kestrel-baas", title: "Kestrel BaaS Annual Expansion", stageKey: "discovery", companyKey: "kestrel-api", contactKey: "ka-2", valueCents: 94_000_00, status: "open", position: 1, stageEnteredDaysAgo: 9, closeOffsetDays: 28, ownerUserId: devonId, teamId: salesTeamId },
    { key: "cobalt-aml", title: "Cobalt AML Alert Triage Module", stageKey: "qualified", companyKey: "cobalt-risk", contactKey: "cr-1", valueCents: 52_000_00, status: "open", position: 1, stageEnteredDaysAgo: 5, closeOffsetDays: 45, ownerUserId: devonId, teamId: salesTeamId },
    { key: "northstar-fx", title: "Northstar Multi-Currency FX Add-on", stageKey: "lead-in", companyKey: "northstar", contactKey: "ns-2", valueCents: 45_000_00, status: "open", position: 0, stageEnteredDaysAgo: 3, closeOffsetDays: 60, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "vanguard-global", title: "Vanguard Ledger Global Seat Expansion", stageKey: "proposal", companyKey: "vanguard-ledger", contactKey: "vl-1", valueCents: 112_000_00, status: "open", position: 2, stageEnteredDaysAgo: 4, closeOffsetDays: 18, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "meridian-audit", title: "Meridian Immutable Audit Vault", stageKey: "lead-in", companyKey: "meridian-clearing", contactKey: "mc-2", valueCents: 78_000_00, status: "open", position: 1, stageEnteredDaysAgo: 2, closeOffsetDays: 75, ownerUserId, teamId: enterpriseTeamId },
    { key: "kestrel-sandbox", title: "Kestrel Dedicated Sandbox Cluster", stageKey: "qualified", companyKey: "kestrel-api", contactKey: "ka-1", valueCents: 29_500_00, status: "open", position: 2, stageEnteredDaysAgo: 8, closeOffsetDays: 21, ownerUserId: devonId, teamId: salesTeamId },
    { key: "vanguard-base", title: "Vanguard Ledger Enterprise License", stageKey: "closed-won", companyKey: "vanguard-ledger", contactKey: "vl-1", valueCents: 260_000_00, status: "won", position: 0, stageEnteredDaysAgo: 20, closeOffsetDays: -20, closedDaysAgo: 20, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "alder-legacy", title: "Alder Compliance Starter Annual", stageKey: "closed-lost", companyKey: "alder-compliance", contactKey: "ac-2", valueCents: 19_000_00, status: "lost", position: 0, stageEnteredDaysAgo: 15, closeOffsetDays: -15, closedDaysAgo: 15, lostReason: "Budget frozen until Q2 compliance review", ownerUserId: devonId, teamId: salesTeamId },
  ];

  const dealIds = new Map<string, string>();
  for (const d of dealFixtures) {
    const id = seedUuid(`acme:deal:${d.key}`);
    dealIds.set(d.key, id);
    const stageEnteredAt = new Date(nowMs - d.stageEnteredDaysAgo * DAY_MS);
    const createdAt = new Date(nowMs - (d.stageEnteredDaysAgo + 12) * DAY_MS);
    const closeDate = new Date(nowMs + d.closeOffsetDays * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const closedAt =
      d.closedDaysAgo !== undefined
        ? new Date(nowMs - d.closedDaysAgo * DAY_MS)
        : null;

    await tx
      .insert(deals)
      .values({
        id,
        tenantId,
        pipelineId: pipelineRow.id,
        stageId: stageIds.get(d.stageKey)!,
        companyId: companyIds.get(d.companyKey)!,
        primaryContactId: contactIds.get(d.contactKey)!,
        title: d.title,
        valueCents: d.valueCents,
        currency: "USD",
        status: d.status,
        position: d.position,
        expectedCloseDate: closeDate,
        stageEnteredAt,
        closedAt,
        lostReason: d.lostReason ?? null,
        ownerUserId: d.ownerUserId,
        teamId: d.teamId,
        customFields: {},
        createdByUserId: ownerUserId,
        createdAt,
        updatedAt: stageEnteredAt,
      })
      .onConflictDoNothing();
  }

  // 7. 10 Leads (1 converted linked to real company + contact + deal).
  const leadFixtures: Array<{
    key: string;
    status: LeadStatus;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    companyName: string;
    companyDomain: string;
    jobTitle: string;
    source: string;
    estimatedValueCents: number;
    disqualifiedReason?: string;
    ownerUserId: string;
    teamId: string;
    targetGoLive?: string;
    converted?: boolean;
  }> = [
    { key: "elena-converted", status: "converted", firstName: "Elena", lastName: "Vance", email: "elena.vance@northstartreasury.com", phone: "+1-415-555-0111", companyName: "Northstar Treasury", companyDomain: "northstartreasury.com", jobTitle: "VP of Finance", source: "inbound_web", estimatedValueCents: 185_000_00, ownerUserId: mayaId, teamId: enterpriseTeamId, targetGoLive: "2027-02-01", converted: true },
    { key: "l-02", status: "qualified", firstName: "Rachel", lastName: "Thorne", email: "rachel.thorne@solarispay.io", phone: "+1-415-555-0201", companyName: "Solaris Pay", companyDomain: "solarispay.io", jobTitle: "Head of RevOps", source: "referral", estimatedValueCents: 82_000_00, ownerUserId: mayaId, teamId: enterpriseTeamId, targetGoLive: "2027-03-15" },
    { key: "l-03", status: "qualified", firstName: "Mateo", lastName: "Silva", email: "mateo.silva@vergeclearing.com", phone: "+1-305-555-0202", companyName: "Verge Clearing", companyDomain: "vergeclearing.com", jobTitle: "Director of Partnerships", source: "partner", estimatedValueCents: 120_000_00, ownerUserId: devonId, teamId: salesTeamId },
    { key: "l-04", status: "working", firstName: "Amara", lastName: "Diallo", email: "amara.diallo@finbridge.co", phone: "+1-917-555-0203", companyName: "FinBridge", companyDomain: "finbridge.co", jobTitle: "VP Commercial", source: "outbound", estimatedValueCents: 64_000_00, ownerUserId: devonId, teamId: salesTeamId },
    { key: "l-05", status: "working", firstName: "Jonas", lastName: "Berg", email: "jonas.berg@fjordtreasury.com", phone: "+1-617-555-0204", companyName: "Fjord Treasury", companyDomain: "fjordtreasury.com", jobTitle: "CFO", source: "inbound_web", estimatedValueCents: 95_000_00, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "l-06", status: "working", firstName: "Leila", lastName: "Farah", email: "leila.farah@arcadiafin.io", phone: "+1-408-555-0205", companyName: "Arcadia Financial", companyDomain: "arcadiafin.io", jobTitle: "Head of Strategy", source: "fintech", estimatedValueCents: 54_000_00, ownerUserId: devonId, teamId: salesTeamId },
    { key: "l-07", status: "new", firstName: "Ethan", lastName: "Cho", email: "ethan.cho@ledgercraft.dev", phone: "+1-206-555-0206", companyName: "LedgerCraft", companyDomain: "ledgercraft.dev", jobTitle: "Co-founder", source: "inbound_web", estimatedValueCents: 38_000_00, ownerUserId: devonId, teamId: salesTeamId },
    { key: "l-08", status: "new", firstName: "Chloe", lastName: "Bennett", email: "chloe.bennett@harborcard.com", phone: "+1-312-555-0207", companyName: "Harbor Card", companyDomain: "harborcard.com", jobTitle: "VP Growth", source: "referral", estimatedValueCents: 71_000_00, ownerUserId: mayaId, teamId: enterpriseTeamId },
    { key: "l-09", status: "new", firstName: "Samir", lastName: "Desai", email: "samir.desai@nexusremit.io", phone: "+1-737-555-0208", companyName: "Nexus Remit", companyDomain: "nexusremit.io", jobTitle: "Compliance Lead", source: "outbound", estimatedValueCents: 46_000_00, ownerUserId: devonId, teamId: salesTeamId },
    { key: "l-10", status: "disqualified", firstName: "Kyle", lastName: "Mercer", email: "kyle.mercer@tinyshop.example", phone: "+1-503-555-0209", companyName: "TinyShop Local", companyDomain: "tinyshop.example", jobTitle: "Owner", source: "inbound_web", estimatedValueCents: 4_800_00, disqualifiedReason: "Below minimum B2B seat threshold", ownerUserId: devonId, teamId: salesTeamId },
  ];

  const leadIds = new Map<string, string>();
  for (let i = 0; i < leadFixtures.length; i += 1) {
    const l = leadFixtures[i]!;
    const id = seedUuid(`acme:lead:${l.key}`);
    leadIds.set(l.key, id);
    const createdAt = new Date(nowMs - (38 - i * 3) * DAY_MS);
    const convertedAt = l.converted ? new Date(nowMs - 34 * DAY_MS) : null;

    await tx
      .insert(leads)
      .values({
        id,
        tenantId,
        status: l.status,
        firstName: l.firstName,
        lastName: l.lastName,
        email: l.email,
        phone: l.phone,
        companyName: l.companyName,
        companyDomain: l.companyDomain,
        jobTitle: l.jobTitle,
        source: l.source,
        estimatedValueCents: l.estimatedValueCents,
        currency: "USD",
        disqualifiedReason: l.disqualifiedReason ?? null,
        ownerUserId: l.ownerUserId,
        teamId: l.teamId,
        customFields: l.targetGoLive ? { target_go_live: l.targetGoLive } : {},
        convertedAt,
        convertedByUserId: l.converted ? mayaId : null,
        convertedCompanyId: l.converted ? companyIds.get("northstar")! : null,
        convertedContactId: l.converted ? contactIds.get("ns-1")! : null,
        convertedDealId: l.converted ? dealIds.get("northstar-core")! : null,
        createdByUserId: ownerUserId,
        createdAt,
        updatedAt: convertedAt ?? createdAt,
      })
      .onConflictDoNothing();
  }

  // 8. 18 Activities (each linked to EXACTLY 1 target entity).
  const activityFixtures: Array<{
    key: string;
    activityType: ActivityType;
    subject: string;
    body: string;
    daysAgo: number;
    actorUserId: string;
    teamId: string;
    target:
      | { kind: "company"; key: string }
      | { kind: "contact"; key: string }
      | { kind: "lead"; key: string }
      | { kind: "deal"; key: string };
  }> = [
    { key: "act-01", activityType: "meeting", subject: "Executive alignment call", body: "Reviewed treasury automation roadmap and Q1 rollout milestones.", daysAgo: 1, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "northstar-core" } },
    { key: "act-02", activityType: "email", subject: "SOC 2 Type II report shared", body: "Delivered latest attestation package to security review team.", daysAgo: 2, actorUserId: ownerUserId, teamId: enterpriseTeamId, target: { kind: "company", key: "meridian-clearing" } },
    { key: "act-03", activityType: "call", subject: "Pricing negotiation follow-up", body: "Confirmed annual billing discount for 3-year commitment.", daysAgo: 3, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "vanguard-global" } },
    { key: "act-04", activityType: "note", subject: "Security questionnaire pending", body: "Waiting on SSO SAML metadata from IT architecture.", daysAgo: 4, actorUserId: ownerUserId, teamId: enterpriseTeamId, target: { kind: "contact", key: "mc-2" } },
    { key: "act-05", activityType: "call", subject: "Qualification discovery", body: "Confirmed 45+ sales reps and multi-currency USD/EUR requirement.", daysAgo: 5, actorUserId: devonId, teamId: salesTeamId, target: { kind: "lead", key: "l-02" } },
    { key: "act-06", activityType: "email", subject: "Sandbox API credentials guide", body: "Sent developer onboarding checklist for webhook verification.", daysAgo: 5, actorUserId: devonId, teamId: salesTeamId, target: { kind: "contact", key: "ka-1" } },
    { key: "act-07", activityType: "status_change", subject: "Lead converted to opportunity", body: "Converted inbound lead into Northstar Treasury company, contact, and deal.", daysAgo: 34, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "lead", key: "elena-converted" } },
    { key: "act-08", activityType: "meeting", subject: "Technical deep-dive demo", body: "Walked engineering team through custom fields and idempotent conversion.", daysAgo: 6, actorUserId: devonId, teamId: salesTeamId, target: { kind: "deal", key: "helios-embedded" } },
    { key: "act-09", activityType: "note", subject: "Champion promoted to SVP", body: "Internal sponsor expansion opens Q2 cross-sell potential.", daysAgo: 7, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "company", key: "vanguard-ledger" } },
    { key: "act-10", activityType: "call", subject: "Legal redlines check-in", body: "DPA liability cap clause approved by outside counsel.", daysAgo: 8, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "brampton-wealth" } },
    { key: "act-11", activityType: "email", subject: "Renewal kickoff agenda", body: "Proposed seat tier upgrade prior to anniversary date.", daysAgo: 9, actorUserId: devonId, teamId: salesTeamId, target: { kind: "company", key: "kestrel-api" } },
    { key: "act-12", activityType: "meeting", subject: "Outbound intro with CFO", body: "Strong interest in forecasting and stalled-deal aging alerts.", daysAgo: 10, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "lead", key: "l-05" } },
    { key: "act-13", activityType: "note", subject: "Competitor comparison notes", body: "Differentiator is strict tenant isolation and audit immutability.", daysAgo: 11, actorUserId: devonId, teamId: salesTeamId, target: { kind: "deal", key: "cobalt-aml" } },
    { key: "act-14", activityType: "email", subject: "Post-mortem feedback summary", body: "Prospect requested revisit after Q2 compliance budget unlocks.", daysAgo: 15, actorUserId: devonId, teamId: salesTeamId, target: { kind: "deal", key: "alder-legacy" } },
    { key: "act-15", activityType: "call", subject: "Initial referral touchpoint", body: "Warm intro from Vanguard Ledger executive sponsor.", daysAgo: 12, actorUserId: devonId, teamId: salesTeamId, target: { kind: "lead", key: "l-03" } },
    { key: "act-16", activityType: "note", subject: "Procurement cycle timeline", body: "Board sign-off required for deals above $100k ACV.", daysAgo: 14, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "contact", key: "ns-1" } },
    { key: "act-17", activityType: "meeting", subject: "Quarterly business review", body: "Reviewed 98% adoption across commercial sales desks.", daysAgo: 16, actorUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "company", key: "brampton-cap" } },
    { key: "act-18", activityType: "email", subject: "Follow-up on FinBridge trial", body: "Shared implementation SLA and data migration checklist.", daysAgo: 17, actorUserId: devonId, teamId: salesTeamId, target: { kind: "lead", key: "l-04" } },
  ];

  for (const act of activityFixtures) {
    const occurredAt = new Date(nowMs - act.daysAgo * DAY_MS);
    await tx
      .insert(activities)
      .values({
        id: seedUuid(`acme:activity:${act.key}`),
        tenantId,
        activityType: act.activityType,
        subject: act.subject,
        body: act.body,
        occurredAt,
        companyId:
          act.target.kind === "company" ? companyIds.get(act.target.key)! : null,
        contactId:
          act.target.kind === "contact" ? contactIds.get(act.target.key)! : null,
        leadId: act.target.kind === "lead" ? leadIds.get(act.target.key)! : null,
        dealId: act.target.kind === "deal" ? dealIds.get(act.target.key)! : null,
        actorUserId: act.actorUserId,
        teamId: act.teamId,
        metadata: { seeded: true },
        createdAt: occurredAt,
        updatedAt: occurredAt,
      })
      .onConflictDoNothing();
  }

  // 9. 10 Tasks (3 open overdue 2-7 days ago, mix of linked + standalone).
  const taskFixtures: Array<{
    key: string;
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueOffsetDays: number;
    completedDaysAgo?: number;
    ownerUserId: string;
    teamId: string;
    target?:
      | { kind: "company"; key: string }
      | { kind: "contact"; key: string }
      | { kind: "lead"; key: string }
      | { kind: "deal"; key: string };
  }> = [
    { key: "t-01", title: "Send revised Northstar MSA redlines", description: "Incorporate annual SLA credit language from legal review.", status: "open", priority: "urgent", dueOffsetDays: -7, ownerUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "northstar-core" } },
    { key: "t-02", title: "Follow up on Meridian security sign-off", description: "Confirm architecture team closed remaining webhook questions.", status: "open", priority: "high", dueOffsetDays: -4, ownerUserId, teamId: enterpriseTeamId, target: { kind: "deal", key: "meridian-settlement" } },
    { key: "t-03", title: "Re-engage Brampton VP Engineering", description: "Schedule SSO sandbox walkthrough before quarter-end.", status: "open", priority: "high", dueOffsetDays: -2, ownerUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "brampton-wealth" } },
    { key: "t-04", title: "Prepare Helios ROI deck", description: "Include payroll partner seat expansion projections.", status: "open", priority: "medium", dueOffsetDays: 2, ownerUserId: devonId, teamId: salesTeamId, target: { kind: "deal", key: "helios-embedded" } },
    { key: "t-05", title: "Qualify inbound Solaris Pay lead", description: "Confirm CRM migration timeline and budget owner.", status: "open", priority: "medium", dueOffsetDays: 3, ownerUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "lead", key: "l-02" } },
    { key: "t-06", title: "Update Q1 territory coverage sheet", description: "Standalone ops task for weekly revenue review.", status: "open", priority: "low", dueOffsetDays: 5, ownerUserId, teamId: enterpriseTeamId },
    { key: "t-07", title: "Share Kestrel webhook retry docs", description: "Cover idempotency key semantics and HMAC signature header.", status: "open", priority: "medium", dueOffsetDays: 6, ownerUserId: devonId, teamId: salesTeamId, target: { kind: "contact", key: "ka-1" } },
    { key: "t-08", title: "Verify Cobalt AML compliance requirements", description: "Check SOC 2 Type II expiration date.", status: "completed", priority: "medium", dueOffsetDays: -5, completedDaysAgo: 6, ownerUserId: devonId, teamId: salesTeamId, target: { kind: "company", key: "cobalt-risk" } },
    { key: "t-09", title: "Archive Vanguard onboarding checklist", description: "All enterprise seats provisioned and active.", status: "completed", priority: "low", dueOffsetDays: -12, completedDaysAgo: 13, ownerUserId: mayaId, teamId: enterpriseTeamId, target: { kind: "deal", key: "vanguard-base" } },
    { key: "t-10", title: "Confirm quarterly pipeline review agenda", description: "Standalone planning task completed ahead of kickoff.", status: "completed", priority: "medium", dueOffsetDays: -8, completedDaysAgo: 9, ownerUserId, teamId: enterpriseTeamId },
  ];

  for (const t of taskFixtures) {
    const dueAt = new Date(nowMs + t.dueOffsetDays * DAY_MS);
    const completedAt =
      t.status === "completed" && t.completedDaysAgo !== undefined
        ? new Date(nowMs - t.completedDaysAgo * DAY_MS)
        : null;
    await tx
      .insert(tasks)
      .values({
        id: seedUuid(`acme:task:${t.key}`),
        tenantId,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        dueAt,
        completedAt,
        completedByUserId: completedAt ? t.ownerUserId : null,
        companyId:
          t.target?.kind === "company" ? companyIds.get(t.target.key)! : null,
        contactId:
          t.target?.kind === "contact" ? contactIds.get(t.target.key)! : null,
        leadId: t.target?.kind === "lead" ? leadIds.get(t.target.key)! : null,
        dealId: t.target?.kind === "deal" ? dealIds.get(t.target.key)! : null,
        ownerUserId: t.ownerUserId,
        teamId: t.teamId,
        createdByUserId: ownerUserId,
      })
      .onConflictDoNothing();
  }
}

async function seedGlobexIsolationFixture(params: {
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
  tenantId: string;
  ownerUserId: string;
  coreTeamId: string;
  nowMs: number;
}): Promise<void> {
  const { tx, tenantId, ownerUserId, coreTeamId, nowMs } = params;

  const companyId = seedUuid("globex:company:eu-payments");
  await tx
    .insert(companies)
    .values({
      id: companyId,
      tenantId,
      name: "Globex Payments EU",
      domain: "globexpayments.eu",
      industry: "Cross-Border Payments",
      employeeCount: 180,
      annualRevenueCents: 31_000_000_00,
      currency: "EUR",
      websiteUrl: "https://globexpayments.eu",
      ownerUserId,
      teamId: coreTeamId,
      customFields: {},
      externalSource: "fintech",
      externalId: "globex_eu_01",
      createdByUserId: ownerUserId,
      createdAt: new Date(nowMs - 20 * DAY_MS),
      updatedAt: new Date(nowMs - 20 * DAY_MS),
    })
    .onConflictDoNothing();

  const contactId = seedUuid("globex:contact:hans-weber");
  await tx
    .insert(contacts)
    .values({
      id: contactId,
      tenantId,
      companyId,
      firstName: "Hans",
      lastName: "Weber",
      email: "hans.weber@globexpayments.eu",
      phone: "+49-30-5550190",
      jobTitle: "Managing Director",
      lifecycleStatus: "opportunity",
      ownerUserId,
      teamId: coreTeamId,
      customFields: {},
      createdByUserId: ownerUserId,
    })
    .onConflictDoNothing();

  const pipelineId = seedUuid("globex:pipeline:eu-sales");
  await tx
    .insert(pipelines)
    .values({
      id: pipelineId,
      tenantId,
      name: "EU Sales Pipeline",
      description: "Isolated EUR pipeline for Globex tenant",
      isDefault: true,
      currency: "EUR",
      createdByUserId: ownerUserId,
    })
    .onConflictDoNothing();

  const stageId = seedUuid("globex:stage:discovery");
  await tx
    .insert(pipelineStages)
    .values({
      id: stageId,
      tenantId,
      pipelineId,
      name: "Discovery",
      sortOrder: 0,
      probability: 30,
      isWon: false,
      isLost: false,
      color: "blue",
    })
    .onConflictDoNothing();

  await tx
    .insert(deals)
    .values({
      id: seedUuid("globex:deal:sepa-instant"),
      tenantId,
      pipelineId,
      stageId,
      companyId,
      primaryContactId: contactId,
      title: "SEPA Instant Rails Expansion",
      valueCents: 115_000_00,
      currency: "EUR",
      status: "open",
      position: 0,
      stageEnteredAt: new Date(nowMs - 10 * DAY_MS),
      ownerUserId,
      teamId: coreTeamId,
      customFields: {},
      createdByUserId: ownerUserId,
    })
    .onConflictDoNothing();
}

async function seed(): Promise<void> {
  const { email, password } = readSeedCredentials();
  const db = getDb();
  const correlationId = `seed-${randomUUID()}`;
  const nowMs = Date.now();

  await db.transaction(async (tx) => {
    const [existingUser] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email))
      .limit(1);

    let ownerUserId = existingUser?.id;
    if (!ownerUserId) {
      ownerUserId = randomUUID();
      await tx
        .insert(user)
        .values({
          id: ownerUserId,
          name: "Workspace Owner",
          email,
          emailVerified: true,
        })
        .onConflictDoNothing({ target: user.email });

      const [reloaded] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, email))
        .limit(1);
      if (!reloaded) {
        throw new Error("Failed to resolve seeded owner user");
      }
      ownerUserId = reloaded.id;
    }

    const [existingAccount] = await tx
      .select({ id: account.id })
      .from(account)
      .where(
        and(
          eq(account.userId, ownerUserId),
          eq(account.providerId, "credential"),
        ),
      )
      .limit(1);

    if (!existingAccount) {
      const passwordHash = await hashPassword(password);
      await tx.insert(account).values({
        id: randomUUID(),
        accountId: ownerUserId,
        providerId: "credential",
        userId: ownerUserId,
        password: passwordHash,
      });
    }

    for (const fixture of TENANT_FIXTURES) {
      await tx
        .insert(tenants)
        .values({
          name: fixture.name,
          slug: fixture.slug,
          defaultCurrency: fixture.defaultCurrency,
          repCsvExportEnabled: false,
        })
        .onConflictDoNothing({ target: tenants.slug });

      const [tenant] = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, fixture.slug))
        .limit(1);
      if (!tenant) {
        throw new Error(`Failed to resolve seeded tenant: ${fixture.slug}`);
      }

      const teamMap = new Map<string, string>();
      let primaryTeamId: string | null = null;
      for (const teamFixture of fixture.teams) {
        await tx
          .insert(teams)
          .values({
            tenantId: tenant.id,
            name: teamFixture.name,
            description: teamFixture.description,
          })
          .onConflictDoNothing();

        const [teamRow] = await tx
          .select({ id: teams.id })
          .from(teams)
          .where(
            and(
              eq(teams.tenantId, tenant.id),
              sql`lower(${teams.name}) = lower(${teamFixture.name})`,
            ),
          )
          .limit(1);
        if (teamRow) {
          teamMap.set(teamFixture.name, teamRow.id);
          if (!primaryTeamId) {
            primaryTeamId = teamRow.id;
          }
        }
      }

      await tx
        .insert(memberships)
        .values({
          tenantId: tenant.id,
          userId: ownerUserId,
          role: "OWNER",
          teamId: primaryTeamId,
          status: "ACTIVE",
          themePreference: "system",
        })
        .onConflictDoNothing({
          target: [memberships.tenantId, memberships.userId],
        });

      const [existingAudit] = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.tenantId, tenant.id),
            eq(auditLogs.action, "tenant.created"),
          ),
        )
        .limit(1);

      if (!existingAudit) {
        await tx.insert(auditLogs).values({
          tenantId: tenant.id,
          actorUserId: ownerUserId,
          actorRole: "OWNER",
          actorTeamId: primaryTeamId,
          action: "tenant.created",
          entityType: "tenant",
          entityId: tenant.id,
          diffSummary: {
            slug: fixture.slug,
            defaultCurrency: fixture.defaultCurrency,
            repCsvExportEnabled: false,
            seeded: true,
          },
          correlationId,
        });
      }

      if (fixture.slug === "acme-corp") {
        const salesTeamId = teamMap.get("Sales");
        const enterpriseTeamId = teamMap.get("Enterprise");
        if (!salesTeamId || !enterpriseTeamId) {
          throw new Error("Failed to resolve Acme Sales/Enterprise teams");
        }
        await seedAcmeCrm({
          tx,
          tenantId: tenant.id,
          ownerUserId,
          salesTeamId,
          enterpriseTeamId,
          nowMs,
        });
      } else if (fixture.slug === "globex-inc") {
        const coreTeamId = teamMap.get("Core");
        if (!coreTeamId) {
          throw new Error("Failed to resolve Globex Core team");
        }
        await seedGlobexIsolationFixture({
          tx,
          tenantId: tenant.id,
          ownerUserId,
          coreTeamId,
          nowMs,
        });
      }
    }
  });

  logger.info("Seed completed successfully", {
    tenants: TENANT_FIXTURES.map((t) => t.slug),
  });
}

seed()
  .catch((err) => {
    logger.error("Seed failed", { err });
    process.exitCode = 1;
  })
  .finally(() => {
    closeLocalDb();
  });
