import { expect, test, type Page } from "@playwright/test";
import {
  apiDeleteAll,
  applyStorageState,
  getCachedOwnerAuthState,
  type CachedStorageState,
} from "./helpers/auth";

const RUN_ID = `${Date.now().toString(36)}`;

async function settle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
}

interface DialogGeometry {
  width: number;
  height: number;
  scrollHeight: number;
  clientHeight: number;
  fitsViewport: boolean;
  orphanRows: Array<{
    gridIndex: number;
    y: number;
    items: string[];
    usedWidthPx: number;
    gridWidthPx: number;
  }>;
}

async function inspectOpenDialogGeometry(page: Page): Promise<DialogGeometry> {
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toBeVisible();
  await settle(page);

  return dialog.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const grids = Array.from(el.querySelectorAll("div")).filter(
      (d) => getComputedStyle(d).display === "grid",
    );

    const orphanRows: DialogGeometry["orphanRows"] = [];
    grids.forEach((g, gridIndex) => {
      const gs = getComputedStyle(g);
      const gr = g.getBoundingClientRect();
      const cols = gs.gridTemplateColumns.split(/\s+/).filter(Boolean);
      if (cols.length < 2 || gr.width <= 0) return;

      const rowsByY = new Map<number, Array<{ label: string; width: number }>>();
      for (const ch of Array.from(g.children)) {
        const cr = ch.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        const yKey = Math.round((cr.y - gr.y) / 4) * 4;
        const label =
          ch.querySelector("label")?.textContent?.trim() ||
          ch.textContent?.trim().slice(0, 40) ||
          "";
        if (!rowsByY.has(yKey)) rowsByY.set(yKey, []);
        rowsByY.get(yKey)!.push({ label, width: cr.width });
      }

      for (const [y, items] of rowsByY.entries()) {
        const usedWidthPx = Math.round(
          items.reduce((acc, item) => acc + item.width, 0),
        );
        if (usedWidthPx < gr.width * 0.72) {
          orphanRows.push({
            gridIndex,
            y,
            items: items.map((i) => i.label),
            usedWidthPx,
            gridWidthPx: Math.round(gr.width),
          });
        }
      }
    });

    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      fitsViewport:
        rect.x >= 0 &&
        rect.y >= 0 &&
        rect.right <= window.innerWidth + 1 &&
        rect.bottom <= window.innerHeight + 1,
      orphanRows,
    };
  });
}

test.describe("Full CRM QA Swarm (Shell, Overview, Modals, Pagination, Admin)", () => {
  let cachedStorageState: CachedStorageState | undefined;
  let cachedTenantId = "";

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(60_000);
    const auth = await getCachedOwnerAuthState(browser);
    cachedStorageState = auth.storageState;
    cachedTenantId = auth.tenantId;
  });

  test("Overview, Global Shell, KPI tooltips, Charts, Triage & Command Palette have zero runtime errors", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1440, height: 900 });

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const badResponses: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/");
    await expect(page.getByTestId("dashboard-kpi-strip")).toBeVisible();
    await settle(page);

    // 1. KPI strip: 4 cards + info tooltip open/close (regression guard for click-vs-hover/focus state race)
    const kpiStrip = page.getByTestId("dashboard-kpi-strip");
    await expect(kpiStrip.locator("> div")).toHaveCount(4);
    const infoBtn = kpiStrip.getByRole("button", {
      name: /How Open Pipeline is calculated/i,
    });
    await infoBtn.click();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await infoBtn.click();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await infoBtn.click();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    // 2. Date range switcher: 7D, 30D, 90D, QTD
    const rangeGroup = page.getByRole("group", { name: "Date range" });
    for (const label of ["7D", "90D", "QTD", "30D"] as const) {
      await rangeGroup.getByRole("button", { name: label, exact: true }).click();
      await settle(page);
    }

    // 3. StageBarChart modes & TriagePanel tabs & Activity chips
    const chartGroup = page.getByRole("group", { name: "Chart metric" });
    for (const m of ["Count", "Weighted", "Value"] as const) {
      await chartGroup.getByRole("button", { name: m, exact: true }).click();
    }
    const triage = page.getByTestId("dashboard-triage-panel");
    for (const t of [/^Tasks/, /^Deals/, /^Leads/, /^All/] as const) {
      await triage.getByRole("tab", { name: t }).click();
    }
    const activityGroup = page.getByRole("group", {
      name: "Filter recent activity by type",
    });
    for (const c of ["Call", "Email", "Meeting", "Note", "All"] as const) {
      await activityGroup.getByRole("button", { name: c, exact: true }).click();
    }

    // 4. Key Accounts table & Workspace Summary
    await expect(page.getByTestId("dashboard-key-accounts-table")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Workspace Summary" }),
    ).toBeVisible();

    // 5. Command Palette (Ctrl+K) search + escape
    await page.keyboard.press("Control+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    await palette.locator("input").fill("Northstar");
    await expect(palette).toContainText("Records", { timeout: 10_000 });
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();

    // 6. Attention bell popover & Quick create + New menu (regression guard: stale deal links use /deals?id=, never 404 /deals/<id>)
    await page.getByTestId("attention-bell-trigger").click();
    await expect(page.getByText("Attention Queue")).toBeVisible();
    const attentionDealLinks = page.locator('[role="menu"] a[href*="/deals"]');
    const dealLinkCount = await attentionDealLinks.count();
    expect(dealLinkCount).toBeGreaterThan(0);
    for (let i = 0; i < dealLinkCount; i += 1) {
      const href = await attentionDealLinks.nth(i).getAttribute("href");
      expect(href).toMatch(/^\/deals\?id=/);
    }
    await page.keyboard.press("Escape");

    await page.getByTestId("quick-create-trigger").click();
    await expect(page.getByRole("menuitem", { name: "New Deal" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "New Lead" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "New Contact" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "New Company" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "New Activity" })).toBeVisible();
    await page.keyboard.press("Escape");

    // 7. Sidebar collapse/expand toggle
    const rail = page.getByTestId("sidebar-rail");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect
      .poll(async () => Math.round((await rail.boundingBox())?.width ?? 0))
      .toBe(64);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect
      .poll(async () => Math.round((await rail.boundingBox())?.width ?? 0))
      .toBe(240);

    expect(badResponses, `HTTP >=400: ${badResponses.join("; ")}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join("; ")}`).toEqual([]);
  });

  test("Add Modals at 1280x720 are compact, do not internally scroll, and have zero orphan grid cells", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1280, height: 720 });

    const cases: Array<{
      name: string;
      url: string;
      open?: (p: Page) => Promise<void>;
    }> = [
      { name: "New Contact", url: "/contacts?new=1" },
      { name: "New Company", url: "/companies?new=1" },
      { name: "New Lead", url: "/leads?new=1" },
      { name: "New Deal", url: "/deals?new=1" },
      { name: "New Task", url: "/activities?new=1" },
      {
        name: "Log Activity",
        url: "/activities",
        open: async (p) => {
          await p.getByRole("button", { name: /Log Activity/i }).first().click();
        },
      },
      {
        name: "New Field",
        url: "/settings/custom-fields",
        open: async (p) => {
          await p.getByRole("button", { name: /New Field/i }).click();
        },
      },
      {
        name: "Invite Member",
        url: "/settings/members",
        open: async (p) => {
          await p.getByTestId("invite-member-button").click();
        },
      },
      {
        name: "Create Team",
        url: "/settings/members",
        open: async (p) => {
          await p.getByRole("button", { name: /New Team/i }).click();
        },
      },
    ];

    for (const item of cases) {
      await page.goto(item.url);
      if (item.open) await item.open(page);
      const geom = await inspectOpenDialogGeometry(page);
      expect(geom.fitsViewport, `${item.name} exceeded 1280x720`).toBe(true);
      expect(
        geom.width,
        `${item.name} width=${geom.width}px > 560px`,
      ).toBeLessThanOrEqual(560);
      expect(
        geom.scrollHeight,
        `${item.name} scrolled internally (${geom.scrollHeight} > ${geom.clientHeight})`,
      ).toBeLessThanOrEqual(geom.clientHeight + 2);
      expect(
        geom.orphanRows,
        `${item.name} has orphan half-width grid rows: ${JSON.stringify(geom.orphanRows)}`,
      ).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }

    // Verify CreateTaskDialog Link-to row stays balanced when selecting a record type
    await page.goto("/activities?new=1");
    await page.locator("#create-task-parent-type").selectOption("company");
    const taskLinkedGeom = await inspectOpenDialogGeometry(page);
    expect(taskLinkedGeom.orphanRows).toEqual([]);
  });

  test("Pagination works across all 8 views (of N / Page X of Y / First / Next / Previous)", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1440, height: 900 });
    const tenantId = cachedTenantId;

    // 1. Companies (8 seeded -> Showing 1-8 of 8, Page 1 of 1)
    await page.goto("/companies");
    const coPag = page.getByTestId("companies-pagination");
    await expect(coPag).toContainText(/Showing 1–\d+ of \d+/);
    await expect(coPag).toContainText(/Page 1 of \d+/);

    // 2. Contacts (16 seeded -> multi-page on 10 / page: Next, Previous, First)
    await page.goto("/contacts");
    const ctPag = page.getByTestId("contacts-pagination");
    await ctPag.getByLabel("Rows per page").selectOption("10");
    await expect(ctPag).toContainText(/Showing 1–10 of \d+/);
    await expect(ctPag).toContainText(/Page 1 of 2/);
    await ctPag.getByRole("button", { name: "Next" }).click();
    await expect(ctPag).toContainText(/Page 2 of 2/);
    await ctPag.getByRole("button", { name: "First page" }).click();
    await expect(ctPag).toContainText(/Page 1 of 2/);
    await ctPag.getByLabel("Rows per page").selectOption("25");

    // 3. Deals table view (12 seeded -> multi-page on 10 / page)
    await page.goto("/deals?view=table");
    const dealPag = page.getByTestId("deals-pagination-bar");
    await dealPag.getByLabel("Rows per page").selectOption("10");
    await expect(dealPag).toContainText(/Showing 1–10 of \d+/);
    await expect(dealPag).toContainText(/Page 1 of 2/);
    await dealPag.getByRole("button", { name: "Next" }).click();
    await expect(dealPag).toContainText(/Page 2 of 2/);
    await dealPag.getByRole("button", { name: "Previous" }).click();
    await expect(dealPag).toContainText(/Page 1 of 2/);
    await dealPag.getByLabel("Rows per page").selectOption("25");

    // 4. Leads (10 seeded -> create 2 temp leads to test Page 1 of 2 -> Next -> First, then clean up)
    const tempLeadIds: string[] = [];
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await page.request.post(
          `/api/workspaces/${tenantId}/leads`,
          {
            data: {
              firstName: `QA-Pag-${RUN_ID}-${i}`,
              lastName: "Tester",
              email: `qa-pag-${RUN_ID}-${i}@example.com`,
              status: "new",
              currency: "USD",
            },
          },
        );
        expect(res.ok()).toBe(true);
        const body = (await res.json()) as { data: { id: string } };
        tempLeadIds.push(body.data.id);
      }

      await page.goto("/leads");
      const leadPag = page.getByTestId("leads-pagination");
      await leadPag.getByLabel("Rows per page").selectOption("10");
      await expect(leadPag).toContainText(/Showing 1–10 of \d+/);
      await expect(leadPag).toContainText(/Page 1 of 2/);
      await leadPag.getByRole("button", { name: "Next" }).click();
      await expect(leadPag).toContainText(/Page 2 of 2/);
      await leadPag.getByRole("button", { name: "First page" }).click();
      await expect(leadPag).toContainText(/Page 1 of 2/);
      await leadPag.getByLabel("Rows per page").selectOption("25");
    } finally {
      await apiDeleteAll(
        page,
        tempLeadIds.map((id) => `/api/workspaces/${tenantId}/leads/${id}`),
      );
    }

    // 5. Activities: client-paginated My Attention & cursor-only Activity Log (18 seeded)
    await page.goto("/activities");
    const taskPag = page.getByTestId("tasks-pagination-bar");
    await expect(taskPag).toContainText(/Showing 1–\d+ of \d+/);
    await expect(taskPag).toContainText(/Page 1 of \d+/);

    await page.goto("/activities?filter=activities");
    const actPag = page.getByTestId("activities-pagination-bar");
    await actPag.getByLabel("Rows per page").selectOption("10");
    await expect(actPag).toContainText("Showing 1–10");
    await expect(actPag).not.toContainText("Showing 1–10 of");
    await expect(actPag).toContainText("Page 1");
    await actPag.getByRole("button", { name: "Next" }).click();
    await expect(actPag).toContainText("Page 2");
    await actPag.getByRole("button", { name: "First page" }).click();
    await expect(actPag).toContainText("Page 1");
    await actPag.getByLabel("Rows per page").selectOption("25");

    // 6. Settings: Members & Custom Fields & Audit Log
    await page.goto("/settings/members");
    const memPag = page.getByTestId("members-pagination-bar");
    await expect(memPag).toBeVisible();
    await expect(memPag).toContainText(/Showing 1–\d+ of \d+/);
    await expect(memPag).toContainText(/Page 1 of \d+/);

    await page.goto("/settings/custom-fields");
    const cfPag = page.getByTestId("custom-fields-pagination-bar");
    await expect(cfPag).toBeVisible();
    await expect(cfPag).toContainText(/Showing 1–\d+ of \d+/);
    await expect(cfPag).toContainText(/Page 1 of \d+/);

    await page.goto("/settings/audit");
    const auditPag = page.getByTestId("audit-pagination-bar");
    await auditPag.getByLabel("Rows per page").selectOption("10");
    await expect(auditPag).toContainText("Showing 1–10");
    await expect(auditPag).toContainText("Page 1");
    await auditPag.getByRole("button", { name: "Next" }).click();
    await expect(auditPag).toContainText("Page 2");
    await auditPag.getByRole("button", { name: "First page" }).click();
    await expect(auditPag).toContainText("Page 1");
  });

  test("Members Teams CRUD + Invite/Revoke & Audit Log filters/drawer", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1440, height: 900 });

    const teamName = `QA-Team-${RUN_ID}`;
    const updatedTeamName = `QA-Team-Edit-${RUN_ID}`;
    const inviteEmail = `qa-invite-${RUN_ID}@example.com`;

    await page.goto("/settings/members");
    await expect(page.getByTestId("members-table")).toBeVisible();

    // Create Team -> Edit Team -> Delete Team (with cleanup in finally)
    let createdTeamId: string | null = null;
    try {
      await page.getByRole("button", { name: /New Team/i }).click();
      await page.locator("#team-name-input").fill(teamName);
      await page.locator("#team-description-input").fill("QA temporary team");
      const createTeamResPromise = page.waitForResponse(
        (res) => res.url().includes("/teams") && res.request().method() === "POST",
      );
      await page.getByRole("button", { name: /Create team/i }).click();
      const createTeamRes = await createTeamResPromise;
      expect(createTeamRes.ok()).toBe(true);
      const createTeamBody = (await createTeamRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      createdTeamId = createTeamBody?.data?.id ?? null;

      await expect(page.getByRole("heading", { name: teamName, exact: true })).toBeVisible();
      const teamCard = page
        .getByRole("region", { name: "Teams" })
        .locator("> div")
        .nth(1)
        .locator("> div")
        .filter({ has: page.getByRole("heading", { name: teamName, exact: true }) })
        .first();
      await teamCard.getByRole("button", { name: "Edit" }).click();
      await page.locator("#team-name-input").fill(updatedTeamName);
      await page.getByRole("button", { name: /Save team/i }).click();
      await expect(
        page.getByRole("heading", { name: updatedTeamName, exact: true }),
      ).toBeVisible();

      const updatedCard = page
        .getByRole("region", { name: "Teams" })
        .locator("> div")
        .nth(1)
        .locator("> div")
        .filter({ has: page.getByRole("heading", { name: updatedTeamName, exact: true }) })
        .first();
      await updatedCard.getByRole("button", { name: "Delete" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /Delete team/i })
        .click();
      await expect(
        page.getByRole("heading", { name: updatedTeamName, exact: true }),
      ).toHaveCount(0);
      createdTeamId = null;
    } finally {
      if (createdTeamId) {
        await apiDeleteAll(page, [
          `/api/workspaces/${cachedTenantId}/teams/${createdTeamId}`,
        ]);
      }
    }

    // Invite Member -> Verify one-time link -> Revoke
    await page.getByTestId("invite-member-button").click();
    const inviteDialog = page.getByTestId("invite-dialog");
    await inviteDialog.locator("#invite-member-email").fill(inviteEmail);
    await inviteDialog.getByRole("button", { name: /Create invite/i }).click();
    await expect(page.getByTestId("one-time-invite-path")).toBeVisible();
    await inviteDialog.getByRole("button", { name: "Done" }).click();

    const inviteRow = page
      .locator("div")
      .filter({ hasText: inviteEmail })
      .filter({ has: page.getByRole("button", { name: "Revoke" }) })
      .last();
    await inviteRow.getByRole("button", { name: "Revoke" }).click();
    await page.getByTestId("confirm-revoke-invite").click();
    await expect(page.getByTestId("revoke-invite-dialog")).toBeHidden();

    // Audit Log filters + drawer redacted JSON diff
    await page.goto("/settings/audit");
    const auditTable = page.getByTestId("audit-table");
    await expect(auditTable).toBeVisible();

    await page.locator("#audit-filter-entity").fill("team");
    await expect(page).toHaveURL(/entityType=team/);
    await page.getByRole("button", { name: /Reset filters/i }).click();
    await expect(page).not.toHaveURL(/entityType=/);

    await auditTable.locator("tbody tr").first().click();
    const auditDrawer = page.getByTestId("audit-detail-drawer");
    await expect(auditDrawer).toBeVisible();
    await expect(auditDrawer.locator("pre")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(auditDrawer).toBeHidden();
  });

  test("Deals ?status=won|lost URL drill-down filters exclusively and Reset clears status", async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1440, height: 900 });

    // ?status=won&view=table
    await page.goto("/deals?status=won&view=table");
    const statusSelect = page.getByLabel("Filter by status");
    await expect(statusSelect).toHaveValue("won");
    const dealsTable = page.getByTestId("deals-table");
    await expect(dealsTable).toBeVisible();
    const wonRows = dealsTable.locator("tbody tr");
    await expect(wonRows.first()).toBeVisible();
    const wonCount = await wonRows.count();
    expect(wonCount).toBeGreaterThan(0);
    for (let i = 0; i < wonCount; i += 1) {
      const text = (await wonRows.nth(i).innerText()).toLowerCase();
      expect(text).toContain("won");
      expect(text).not.toContain("lost");
    }

    // ?status=lost&view=table
    await page.goto("/deals?status=lost&view=table");
    await expect(statusSelect).toHaveValue("lost");
    const lostRows = dealsTable.locator("tbody tr");
    await expect(lostRows.first()).toBeVisible();
    const lostCount = await lostRows.count();
    expect(lostCount).toBeGreaterThan(0);
    for (let i = 0; i < lostCount; i += 1) {
      const text = (await lostRows.nth(i).innerText()).toLowerCase();
      expect(text).toContain("lost");
      expect(text).not.toContain("won");
    }

    // Reset clears ?status= and restores full list
    await page.getByRole("button", { name: /Reset/i }).click();
    await expect(statusSelect).toHaveValue("");
    await expect(page).not.toHaveURL(/[?&]status=/);
    await expect(wonRows).not.toHaveCount(lostCount);
  });
});
