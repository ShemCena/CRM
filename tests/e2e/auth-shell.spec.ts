import { expect, test } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";

test.describe("Auth, health & 3-zone matte shell", () => {
  test("GET /api/health returns 200 ok with security headers", async ({
    request,
  }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });

    const headers = res.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBeTruthy();
    expect(headers["content-security-policy"]).toBeTruthy();
  });

  test("unauthenticated / redirects to /login with SaaS layout, password visibility toggle, and zero theme toggle or signup links", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByRole("heading", { name: "AutoApply CRM" }),
    ).toBeVisible();
    await expect(
      page.getByText("Pipeline clarity and revenue execution in one workspace."),
    ).toBeVisible();
    await expect(page.getByText("Workspace Standards")).toBeVisible();
    await expect(page.getByTestId("login-theme-toggle")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /sign up/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /register/i })).toHaveCount(0);

    // Light Matte is default (no .dark class)
    const isDark = await page
      .locator("html")
      .evaluate((el) => el.classList.contains("dark"));
    expect(isDark).toBe(false);

    // Password visibility toggle works cleanly without submitting
    const passwordInput = page.getByLabel("Password", { exact: true });
    await passwordInput.fill("sample-secret");
    await expect(passwordInput).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(passwordInput).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(passwordInput).toHaveAttribute("type", "password");

    // Invalid credentials surface role="alert"
    await page.getByLabel("Work email").fill("wrong-user@example.com");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator('form [role="alert"]')).toContainText(
      "Invalid email or password.",
    );
  });

  test("unauthenticated GET /api/workspaces returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/workspaces");
    expect(res.status()).toBe(401);
  });

  test("authenticated 3-zone shell toggles theme via TopBar, persists across reload, has zero sign-out in rail, and signs out via top bar", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await loginAsOwner(page);

    await expect(page.getByTestId("sidebar-rail")).toBeVisible();
    await expect(page.getByTestId("top-bar")).toBeVisible();

    // Spec invariant: zero sign-out button inside the left rail.
    const rail = page.getByTestId("sidebar-rail");
    await expect(rail.getByRole("button", { name: /sign out/i })).toHaveCount(0);
    await expect(rail.getByText(/sign out/i)).toHaveCount(0);

    // Light Matte default, then toggle Dark Mode via TopBar and verify reload persistence
    const html = page.locator("html");
    const initialDark = await html.evaluate((el) =>
      el.classList.contains("dark"),
    );
    const themeToggle = page.getByTestId("theme-toggle");
    await expect(themeToggle).toBeVisible();

    const prefSave = page.waitForResponse(
      (res) =>
        res.url().includes("/preferences") && res.request().method() === "PATCH",
    );
    await themeToggle.click();
    await expect
      .poll(() => html.evaluate((el) => el.classList.contains("dark")))
      .toBe(!initialDark);
    await prefSave;

    await page.reload();
    await expect(page.getByTestId("top-bar")).toBeVisible();
    await expect
      .poll(() => html.evaluate((el) => el.classList.contains("dark")))
      .toBe(!initialDark);

    // Restore initial theme cleanly
    const prefRestore = page.waitForResponse(
      (res) =>
        res.url().includes("/preferences") && res.request().method() === "PATCH",
    );
    await page.getByTestId("theme-toggle").click();
    await expect
      .poll(() => html.evaluate((el) => el.classList.contains("dark")))
      .toBe(initialDark);
    await prefRestore;

    // Sign out lives exclusively in Top Bar Account Menu.
    await page.getByTestId("account-menu-trigger").click();
    await page.getByTestId("account-sign-out").click();
    await expect(page).toHaveURL(/\/login$/);
  });
});
