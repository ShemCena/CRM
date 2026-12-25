import { expect, test, type Page } from "@playwright/test";
import {
  applyStorageState,
  getCachedOwnerAuthState,
  type CachedStorageState,
} from "./helpers/auth";

async function expectZeroOverflow(page: Page, route: string) {
  await page.waitForLoadState("networkidle").catch(() => {});
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${route}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

test.describe("Responsive layout & overlay drawer", () => {
  let cachedStorageState: CachedStorageState | undefined;

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(60_000);
    const auth = await getCachedOwnerAuthState(browser);
    cachedStorageState = auth.storageState;
  });

  test("login and accept-invite have zero horizontal overflow on mobile 390x844", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    for (const route of ["/login", "/accept-invite"]) {
      await page.goto(route);
      await expectZeroOverflow(page, route);
    }
  });

  test("desktop member drawer overlays without resizing underlying table", async ({
    page,
    context,
  }) => {
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto("/settings/members");
    const table = page.getByTestId("members-table");
    await expect(table).toBeVisible();

    const widthBefore = await table.evaluate(
      (el) => el.getBoundingClientRect().width,
    );

    // Open the first member row
    await table.locator("tbody tr").first().click();
    const drawer = page.getByTestId("member-detail-drawer");
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(/[?&]member=/);

    const widthAfter = await table.evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    expect(widthAfter).toBe(widthBefore);

    // Escape closes the overlay drawer and clears the URL param
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]member=/);
  });

  test("mobile 390x844 has zero horizontal overflow across all 10 authenticated routes and defaults to card-stack", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await applyStorageState(context, cachedStorageState);
    await page.setViewportSize({ width: 390, height: 844 });

    // Dashboard & General Settings (guards against StageBarChart sr-only table mobile overflow)
    await page.goto("/");
    await expect(page.getByTestId("dashboard-stage-chart")).toBeVisible();
    await expectZeroOverflow(page, "/");

    // Mobile sidebar drawer opens & closes cleanly
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(page.getByTestId("mobile-sidebar-sheet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mobile-sidebar-sheet")).toBeHidden();

    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Workspace Settings" }),
    ).toBeVisible();
    await expectZeroOverflow(page, "/settings");

    // All 8 table/list views render card-stack with desktop table hidden and 0px overflow
    const listRoutes = [
      ["/companies", "companies-table", "companies-card-stack"],
      ["/contacts", "contacts-table", "contacts-card-stack"],
      ["/leads", "leads-table", "leads-card-stack"],
      ["/deals?view=table", "deals-table", "deals-card-stack"],
      ["/activities", "tasks-table", "tasks-card-stack"],
      ["/settings/custom-fields", "custom-fields-table", "custom-fields-card-stack"],
      ["/settings/members", "members-table", "members-card-stack"],
      ["/settings/audit", "audit-table", "audit-card-stack"],
    ] as const;

    for (const [route, tableId, cardId] of listRoutes) {
      await page.goto(route);
      await expect(page.getByTestId(cardId)).toBeVisible();
      await expect(page.getByTestId(tableId)).toBeHidden();
      await expectZeroOverflow(page, route);
    }
  });
});
