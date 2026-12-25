import { expect, test } from "@playwright/test";
import {
  REP_EMAIL,
  REP_PASSWORD,
  loginAs,
  loginAsOwner,
} from "./helpers/auth";

test.describe("Workspace settings, invites & RBAC UI", () => {
  test("unauthenticated settings routes redirect to /login", async ({
    page,
  }) => {
    for (const route of [
      "/settings",
      "/settings/members",
      "/settings/custom-fields",
      "/settings/audit",
    ]) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login$/);
    }
  });

  test("/accept-invite handles missing token and invalid token cleanly", async ({
    page,
  }) => {
    await page.goto("/accept-invite");
    await expect(page.getByTestId("invite-missing-token")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Go to sign in" }),
    ).toBeVisible();

    await page.goto("/accept-invite?token=invalid-probe");
    await page.locator("#invite-name").fill("Probe User");
    await page.locator("#invite-password").fill("ProbePass123456!");
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page.locator('form [role="alert"]')).toContainText(
      /Invalid or expired invitation link\./i,
    );
  });

  test("unknown route renders matte 404 page", async ({ page }) => {
    const res = await page.goto("/does-not-exist-m1-check");
    expect(res?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
  });

  test("OWNER can navigate settings, members, custom fields, and audit log", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await loginAsOwner(page);

    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Workspace Settings" }),
    ).toBeVisible();
    await expect(page.getByTestId("settings-readonly-banner")).toHaveCount(0);

    await page.goto("/settings/members");
    await expect(
      page.getByRole("heading", { name: "Members & Teams" }),
    ).toBeVisible();
    await expect(page.getByTestId("invite-member-button")).toBeVisible();

    await page.goto("/settings/custom-fields");
    await expect(
      page.getByRole("heading", { name: "Custom Fields" }),
    ).toBeVisible();
    await expect(page.getByTestId("custom-fields-readonly-banner")).toHaveCount(0);

    await page.goto("/settings/audit");
    await expect(
      page.getByRole("heading", { name: "Audit Log" }),
    ).toBeVisible();
    await expect(page.getByTestId("audit-forbidden-state")).toHaveCount(0);
  });

  test("REP sees read-only settings and matte 403 on audit log", async ({
    page,
  }) => {
    test.skip(
      !REP_EMAIL || !REP_PASSWORD,
      "Set E2E_REP_EMAIL and E2E_REP_PASSWORD with a seeded REP user.",
    );

    await loginAs(page, REP_EMAIL ?? "", REP_PASSWORD ?? "");

    await page.goto("/settings");
    await expect(page.getByTestId("settings-readonly-banner")).toBeVisible();

    await page.goto("/settings/audit");
    await expect(page.getByTestId("audit-forbidden-state")).toBeVisible();
  });
});
