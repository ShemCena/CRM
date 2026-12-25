import { expect, test, type Page } from "@playwright/test";
import {
  applyStorageState,
  getCachedOwnerAuthState,
  type CachedStorageState,
} from "./helpers/auth";

const ALL_ROUTES = [
  "/",
  "/deals",
  "/leads",
  "/companies",
  "/contacts",
  "/activities",
  "/settings",
  "/settings/members",
  "/settings/custom-fields",
  "/settings/audit",
] as const;

async function ensureExpandedRail(page: Page) {
  await expect(page.getByTestId("sidebar-rail")).toBeVisible();
  await page.evaluate(() => {
    window.localStorage.setItem("autoapply-rail-collapsed", "0");
    window.dispatchEvent(new Event("autoapply-rail-change"));
  });
}

async function waitForSettle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(
    () =>
      new Promise<void>((resolveRaf) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolveRaf())),
      ),
  );
}

async function assertDialogFitsViewport(
  page: Page,
  label: string,
  vp: { width: number; height: number },
) {
  const dialog = page.getByRole("dialog").last();
  await expect(dialog, `${label} dialog did not open`).toBeVisible();
  await waitForSettle(page);
  const box = await dialog.boundingBox();
  expect(box, `${label} boundingBox missing`).not.toBeNull();
  expect(box?.x ?? -1, `${label} x < 0 at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(0);
  expect(box?.y ?? -1, `${label} y < 0 at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(0);
  expect(
    (box?.x ?? 0) + (box?.width ?? 0),
    `${label} right edge exceeded ${vp.width}`,
  ).toBeLessThanOrEqual(vp.width + 1);
  expect(
    (box?.y ?? 0) + (box?.height ?? 0),
    `${label} bottom edge exceeded ${vp.height}`,
  ).toBeLessThanOrEqual(vp.height + 1);
}

test.describe("Layout stability, menus, modals & toasts", () => {
  let cachedStorageState: CachedStorageState | undefined;

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(60_000);
    const auth = await getCachedOwnerAuthState(browser);
    cachedStorageState = auth.storageState;
  });

  test.beforeEach(async ({ context }) => {
    await applyStorageState(context, cachedStorageState);
  });

  test("sidebar bounding box is identical (0px delta) across all 10 routes with zero 500s/errors", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const server500s: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("response", (res) => {
      if (res.status() >= 500) {
        server500s.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/");
    await ensureExpandedRail(page);

    let baseline: { x: number; width: number; height: number } | null = null;

    for (const route of ALL_ROUTES) {
      await page.goto(route);
      const rail = page.getByTestId("sidebar-rail");
      await expect(rail).toBeVisible();
      await waitForSettle(page);

      const box = await rail.boundingBox();
      expect(box, `Sidebar boundingBox missing on ${route}`).not.toBeNull();
      const measured = {
        x: Math.round((box?.x ?? 0) * 100) / 100,
        width: Math.round((box?.width ?? 0) * 100) / 100,
        height: Math.round((box?.height ?? 0) * 100) / 100,
      };

      if (!baseline) {
        baseline = measured;
      } else {
        expect(measured.x, `Sidebar x delta on ${route}`).toBe(baseline.x);
        expect(measured.width, `Sidebar width delta on ${route}`).toBe(
          baseline.width,
        );
        expect(measured.height, `Sidebar height delta on ${route}`).toBe(
          baseline.height,
        );
      }
    }

    expect(server500s, `HTTP 500s detected: ${server500s.join("; ")}`).toEqual(
      [],
    );
    expect(pageErrors, `Page errors detected: ${pageErrors.join("; ")}`).toEqual(
      [],
    );
    expect(
      consoleErrors,
      `Console errors detected: ${consoleErrors.join("; ")}`,
    ).toEqual([]);
  });

  test("TopBar workspace pill and account menu open with 0px <main> shift and no body scroll lock", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await ensureExpandedRail(page);
    await waitForSettle(page);

    const main = page.locator("main");
    await expect(main).toBeVisible();
    const beforeBox = await main.boundingBox();
    expect(beforeBox).not.toBeNull();

    for (const triggerId of [
      "workspace-pill-trigger",
      "account-menu-trigger",
    ] as const) {
      const trigger = page.getByTestId(triggerId);
      await expect(trigger).toBeVisible();
      await trigger.click();

      await expect(page.locator('[role="menu"]')).toBeVisible();
      await waitForSettle(page);

      const locked = await page.evaluate(() =>
        document.body.hasAttribute("data-scroll-locked"),
      );
      expect(locked, `body has data-scroll-locked after opening ${triggerId}`).toBe(
        false,
      );

      const openBox = await main.boundingBox();
      expect(openBox?.x, `<main> x shifted on ${triggerId}`).toBe(beforeBox?.x);
      expect(openBox?.y, `<main> y shifted on ${triggerId}`).toBe(beforeBox?.y);
      expect(openBox?.width, `<main> width shifted on ${triggerId}`).toBe(
        beforeBox?.width,
      );

      await page.keyboard.press("Escape");
      await expect(page.locator('[role="menu"]')).toBeHidden();
    }
  });

  test("Dashboard toggles keep sibling card heights locked (0px delta) and Key Accounts has no horizontal scrollbar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await ensureExpandedRail(page);

    const stageChart = page.getByTestId("dashboard-stage-chart");
    const triagePanel = page.getByTestId("dashboard-triage-panel");
    await expect(stageChart).toBeVisible();
    await expect(triagePanel).toBeVisible();
    await waitForSettle(page);

    // Toggle Stage chart modes -> verify Triage sibling height unchanged
    const triageHeightBefore = (await triagePanel.boundingBox())?.height ?? 0;
    const stageHeightBefore = (await stageChart.boundingBox())?.height ?? 0;
    expect(triageHeightBefore).toBeGreaterThan(0);
    expect(stageHeightBefore).toBeGreaterThan(0);

    const chartGroup = page.getByRole("group", { name: "Chart metric" });
    for (const label of ["Value", "Count", "Weighted"] as const) {
      await chartGroup.getByRole("button", { name: label }).click();
      await waitForSettle(page);
      const triageHeightAfter = (await triagePanel.boundingBox())?.height ?? 0;
      const stageHeightAfter = (await stageChart.boundingBox())?.height ?? 0;
      expect(
        triageHeightAfter,
        `Triage height changed after switching chart to ${label}`,
      ).toBe(triageHeightBefore);
      expect(
        stageHeightAfter,
        `Stage chart height changed after switching chart to ${label}`,
      ).toBe(stageHeightBefore);
    }

    // Toggle Triage panel tabs -> verify Stage chart sibling height unchanged
    for (const tabLabel of [/^All/, /^Tasks/, /^Deals/, /^Leads/] as const) {
      const btn = triagePanel.getByRole("tab", { name: tabLabel });
      if ((await btn.count()) > 0) {
        await btn.first().click();
        await waitForSettle(page);
        const stageHeightAfter = (await stageChart.boundingBox())?.height ?? 0;
        expect(
          stageHeightAfter,
          `Stage chart height changed after switching triage tab ${tabLabel}`,
        ).toBe(stageHeightBefore);
      }
    }

    // Toggle Activity chips -> verify right sibling column height unchanged
    const activitySection = page.locator(
      'section[aria-label="Activity and workspace"]',
    );
    await expect(activitySection).toBeVisible();
    const activityCols = activitySection.locator("> div.grid > div");
    const leftCard = activityCols.nth(0);
    const rightCard = activityCols.nth(1);
    const leftHeightBefore = (await leftCard.boundingBox())?.height ?? 0;
    const rightHeightBefore = (await rightCard.boundingBox())?.height ?? 0;
    expect(leftHeightBefore).toBeGreaterThan(0);
    expect(rightHeightBefore).toBeGreaterThan(0);

    for (const chip of ["All", "Call", "Email", "Meeting", "Note"] as const) {
      const chipBtn = leftCard.getByRole("button", { name: chip, exact: true });
      await expect(chipBtn).toBeVisible();
      await chipBtn.click();
      await waitForSettle(page);

      const leftHeightAfter = (await leftCard.boundingBox())?.height ?? 0;
      const rightHeightAfter = (await rightCard.boundingBox())?.height ?? 0;
      expect(
        rightHeightAfter,
        `Right sibling height changed after clicking activity chip ${chip}`,
      ).toBe(rightHeightBefore);
      expect(
        leftHeightAfter,
        `Left activity card height changed after clicking activity chip ${chip}`,
      ).toBe(leftHeightBefore);
    }

    // Key Accounts zero horizontal scrollbar
    const keyAccountsTable = page.getByTestId("dashboard-key-accounts-table");
    if ((await keyAccountsTable.count()) > 0) {
      const hasOverflow = await keyAccountsTable.evaluate((table) => {
        const container = table.parentElement;
        if (!container) return false;
        return container.scrollWidth > container.clientWidth + 1;
      });
      expect(hasOverflow, "Key Accounts container has horizontal scrollbar").toBe(
        false,
      );
    }
  });

  test("/settings wrapper uses max-width 1600px and omits sub-nav", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Workspace Settings" }),
    ).toBeVisible();
    await waitForSettle(page);

    const maxWidth = await page
      .locator("main > div")
      .first()
      .evaluate((el) => window.getComputedStyle(el).maxWidth);
    expect(maxWidth).toBe("1600px");

    await expect(
      page.locator('nav[aria-label="Settings sections"]'),
    ).toHaveCount(0);
  });

  test("All Add modals fit inside 1280x720 and 390x844 viewports, and Toast enter/exit animation & Undo work", async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const modalChecks: Array<{
      label: string;
      url: string;
      open: (p: Page) => Promise<void>;
    }> = [
      {
        label: "New Company",
        url: "/companies?new=1",
        open: async () => {},
      },
      {
        label: "New Contact",
        url: "/contacts?new=1",
        open: async () => {},
      },
      {
        label: "New Lead",
        url: "/leads?new=1",
        open: async () => {},
      },
      {
        label: "New Deal",
        url: "/deals?new=1",
        open: async () => {},
      },
      {
        label: "New Task",
        url: "/activities?new=1",
        open: async () => {},
      },
      {
        label: "Log Activity",
        url: "/activities",
        open: async (p) => {
          await p.getByRole("button", { name: /Log Activity/i }).first().click();
        },
      },
      {
        label: "New Field",
        url: "/settings/custom-fields",
        open: async (p) => {
          await p.getByRole("button", { name: /New Field/i }).click();
        },
      },
      {
        label: "Invite Member",
        url: "/settings/members",
        open: async (p) => {
          await p.getByTestId("invite-member-button").click();
        },
      },
      {
        label: "Create Team",
        url: "/settings/members",
        open: async (p) => {
          await p.getByRole("button", { name: /New Team/i }).click();
        },
      },
    ];

    for (const vp of [
      { width: 1280, height: 720 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const item of modalChecks) {
        await page.goto(item.url);
        await item.open(page);
        await assertDialogFitsViewport(page, item.label, vp);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
      }
    }

    // Toast enter/exit animation & Undo test on 1280x720
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/companies?new=1");
    const companyDialog = page.getByRole("dialog");
    await expect(companyDialog).toBeVisible();

    const tempName = `QA-Toast-${Date.now()}`;
    await companyDialog.getByLabel(/Company name/i).fill(tempName);
    const createPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/companies") && res.request().method() === "POST",
    );
    await companyDialog.getByRole("button", { name: "Create company" }).click();
    const createRes = await createPromise;
    expect(createRes.ok()).toBe(true);
    const createBody = (await createRes.json().catch(() => null)) as {
      data?: { id?: string };
    } | null;
    const companyId = createBody?.data?.id ?? null;
    expect(companyId).toBeTruthy();

    try {
      const createToast = page.getByTestId("toast-item").first();
      await expect(createToast).toBeVisible();
      const enterAnim = await createToast.evaluate((el) => ({
        state: el.getAttribute("data-state"),
        animationName: window.getComputedStyle(el).animationName,
      }));
      expect(enterAnim.state).toBe("open");
      expect(enterAnim.animationName).not.toBe("none");

      await createToast
        .getByRole("button", { name: "Dismiss notification" })
        .click();
      await expect(createToast).toBeHidden({ timeout: 3000 });

      await page
        .getByTestId("companies-table")
        .locator("tbody tr")
        .filter({ hasText: tempName })
        .first()
        .click();
      const drawer = page.getByTestId("company-detail-drawer");
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: /Archive company/i }).click();
      await page.getByTestId("confirm-archive-company").click();
      await expect(drawer).toBeHidden();

      const undoToast = page
        .getByTestId("toast-item")
        .filter({ hasText: "Undo" })
        .first();
      await expect(undoToast).toBeVisible();
      await undoToast.getByRole("button", { name: "Undo" }).click();
      await expect(
        page.getByTestId("toast-item").filter({ hasText: /Restored/i }).first(),
      ).toBeVisible();
    } finally {
      if (companyId) {
        await page.evaluate(async (id) => {
          const sess = (await (await fetch("/api/auth/get-session")).json()) as {
            session?: { activeTenantId?: string };
          };
          let tenantId = sess?.session?.activeTenantId;
          if (!tenantId) {
            const ws = (await (await fetch("/api/workspaces")).json()) as {
              data?: Array<{ id?: string }>;
            };
            tenantId = ws?.data?.[0]?.id;
          }
          if (tenantId) {
            await fetch(`/api/workspaces/${tenantId}/companies/${id}`, {
              method: "DELETE",
            });
          }
        }, companyId);
      }
    }
  });
});
