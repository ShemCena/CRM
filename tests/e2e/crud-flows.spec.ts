import { expect, test } from "@playwright/test";
import {
  apiDeleteAll,
  applyStorageState,
  getCachedOwnerAuthState,
  type CachedStorageState,
} from "./helpers/auth";

const RUN_ID = `${Date.now().toString(36)}`;

test.describe("CRUD flows & end-to-end interactions", () => {
  let cachedStorageState: CachedStorageState | undefined;
  let cachedTenantId = "";

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(60_000);
    const auth = await getCachedOwnerAuthState(browser);
    cachedStorageState = auth.storageState;
    cachedTenantId = auth.tenantId;
  });

  test.beforeEach(async ({ context }) => {
    await applyStorageState(context, cachedStorageState);
  });

  test("Companies: create -> edit -> pagination -> archive dialog (linked counts) -> archive closes drawer cleanly -> Toast Undo -> cleanup", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    const companyName = `QA-Co-${RUN_ID}`;
    const updatedName = `QA-Co-Edit-${RUN_ID}`;
    let companyId: string | null = null;

    try {
      await page.goto("/companies");
      await expect(page.getByTestId("new-company-button")).toBeVisible();
      await page.getByTestId("new-company-button").click();

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(/Company name/i).fill(companyName);
      await dialog.getByLabel(/^Domain$/i).fill(`qa-${RUN_ID}.example.com`);
      const createPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/companies") && res.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: /Create company/i }).click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBe(true);
      const createBody = (await createRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      companyId = createBody?.data?.id ?? null;
      expect(companyId).toBeTruthy();

      await page
        .getByTestId("companies-table")
        .locator("tbody tr")
        .filter({ hasText: companyName })
        .first()
        .click();
      const drawer = page.getByTestId("company-detail-drawer");
      await expect(drawer).toBeVisible();

      // Edit company name
      const nameInput = drawer
        .locator('input[id$="name"], input[name="name"]')
        .first();
      await nameInput.fill(updatedName);
      await drawer.getByRole("button", { name: /Save changes/i }).click();
      await expect(
        page.getByTestId("toast-item").filter({ hasText: /updated|saved/i }).first(),
      ).toBeVisible();

      // Close drawer and verify PaginationBar is visible and functional
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();

      const pagination = page.getByTestId("companies-pagination");
      await expect(pagination).toBeVisible();
      const pageSizeSelect = pagination.getByLabel("Rows per page");
      await expect(pageSizeSelect).toBeVisible();
      await pageSizeSelect.selectOption("10");
      await expect(page).toHaveURL(/[?&]limit=10/);
      await pageSizeSelect.selectOption("25");

      // Re-open company and open Archive confirmation dialog
      await page.goto(`/companies?id=${encodeURIComponent(companyId ?? "")}`);
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: /Archive company/i }).click();

      const archiveDialog = page.getByTestId("archive-company-dialog");
      await expect(archiveDialog).toBeVisible();
      await expect(archiveDialog).toContainText("Linked records affected:");
      await expect(archiveDialog).toContainText("Contacts");
      await expect(archiveDialog).toContainText("Deals");
      await expect(archiveDialog).toContainText("Activities");

      // Confirm archive -> drawer closes cleanly without 404 flash -> Toast Undo restores
      const deletePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/companies/${companyId}`) &&
          res.request().method() === "DELETE",
      );
      await page.getByTestId("confirm-archive-company").click();
      const deleteRes = await deletePromise;
      expect(deleteRes.ok()).toBe(true);

      await expect(archiveDialog).toBeHidden();
      await expect(drawer).toBeHidden();
      await expect(
        page.getByText(/Company not found or outside your access scope/i),
      ).toHaveCount(0);

      const undoToast = page
        .getByTestId("toast-item")
        .filter({ hasText: "Undo" })
        .first();
      await expect(undoToast).toBeVisible();
      await undoToast.getByRole("button", { name: "Undo" }).click();

      await expect(
        page.getByTestId("toast-item").filter({ hasText: /Restored/i }).first(),
      ).toBeVisible();
      await expect(
        page
          .getByTestId("companies-table")
          .locator("tbody tr")
          .filter({ hasText: updatedName })
          .first(),
      ).toBeVisible();
    } finally {
      if (companyId) {
        await apiDeleteAll(page, [
          `/api/workspaces/${tenantId}/companies/${companyId}`,
        ]);
      }
    }
  });

  test("Contacts: create -> open tabbed DetailDrawer -> edit -> archive/restore -> cleanup", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    const firstName = `QA-First-${RUN_ID}`;
    const lastName = `QA-Last`;
    let contactId: string | null = null;

    try {
      await page.goto("/contacts");
      await page.getByTestId("new-contact-button").click();

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(/First name/i).fill(firstName);
      await dialog.getByLabel(/Last name/i).fill(lastName);
      await dialog
        .getByLabel(/Email/i)
        .fill(`qa-contact-${RUN_ID}@example.com`);
      const createPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/contacts") && res.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: /Create contact/i }).click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBe(true);
      const createBody = (await createRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      contactId = createBody?.data?.id ?? null;
      expect(contactId).toBeTruthy();

      await page
        .getByTestId("contacts-table")
        .locator("tbody tr")
        .filter({ hasText: firstName })
        .first()
        .click();
      const drawer = page.getByTestId("contact-detail-drawer");
      await expect(drawer).toBeVisible();

      // Switch tabs in DetailDrawer
      const tablist = drawer.getByRole("tablist", { name: "Contact sections" });
      await expect(tablist).toBeVisible();
      await tablist.getByRole("tab", { name: /Activities/i }).click();
      await expect(
        drawer.getByRole("region", { name: "Activity timeline" }),
      ).toBeVisible();
      await tablist.getByRole("tab", { name: /Deals/i }).click();
      await expect(drawer).toContainText(/Associated deals/i);
      await tablist.getByRole("tab", { name: /Overview/i }).click();

      // Edit contact
      await drawer.getByLabel(/Job title/i).fill("QA Engineer");
      await drawer.getByRole("button", { name: /Save changes/i }).click();
      await expect(
        page.getByTestId("toast-item").filter({ hasText: /updated|saved/i }).first(),
      ).toBeVisible();

      // Archive -> restore
      await drawer.getByRole("button", { name: /Archive contact/i }).click();
      await drawer.getByRole("button", { name: /Confirm archive/i }).click();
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
      if (contactId) {
        await apiDeleteAll(page, [
          `/api/workspaces/${tenantId}/contacts/${contactId}`,
        ]);
      }
    }
  });

  test("Leads: create -> 4-step Convert Lead wizard -> verify converted -> cleanup", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    const firstName = `QA-Lead-${RUN_ID}`;
    const lastName = "Prospect";
    const companyName = `QA-LeadCo-${RUN_ID}`;
    const domain = `qa-lead-${RUN_ID}.example.com`;
    const email = `qa-lead-${RUN_ID}@example.com`;
    let leadId: string | null = null;
    let convertedIds: {
      companyId?: string | null;
      contactId?: string | null;
      dealId?: string | null;
    } = {};

    try {
      await page.goto("/leads");
      await page.getByTestId("new-lead-button").click();

      const createDialog = page.getByRole("dialog");
      await expect(createDialog).toBeVisible();
      await createDialog.getByLabel(/First name/i).fill(firstName);
      await createDialog.getByLabel(/Last name/i).fill(lastName);
      await createDialog.getByLabel(/Email/i).fill(email);
      await createDialog.getByLabel(/Company name/i).fill(companyName);
      const domainInput = createDialog.getByLabel(/Company domain|Domain/i);
      if ((await domainInput.count()) > 0) {
        await domainInput.first().fill(domain);
      }
      const createPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/leads") && res.request().method() === "POST",
      );
      await createDialog.getByRole("button", { name: /Create lead/i }).click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBe(true);
      const createBody = (await createRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      leadId = createBody?.data?.id ?? null;
      expect(leadId).toBeTruthy();

      await page
        .getByTestId("leads-table")
        .locator("tbody tr")
        .filter({ hasText: firstName })
        .first()
        .click();
      const drawer = page.getByTestId("lead-detail-drawer");
      await expect(drawer).toBeVisible();

      // Open 4-step Convert Lead wizard
      await page.getByTestId("open-convert-lead").click();
      const wizard = page.getByTestId("convert-lead-dialog");
      await expect(wizard).toBeVisible();

      await page.getByTestId("convert-step-next-1").click();
      await page.getByTestId("convert-step-next-2").click();
      await page.getByTestId("convert-step-next-3").click();
      const confirmConvertBtn = page.getByTestId("confirm-convert-lead");
      await expect(confirmConvertBtn).toBeVisible();
      await expect(confirmConvertBtn).toBeEnabled();
      await expect(confirmConvertBtn).toHaveText(/Confirm & Convert/i);

      const convertPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/leads/${leadId}/convert`) &&
          res.request().method() === "POST",
      );
      await confirmConvertBtn.click();
      const convertRes = await convertPromise;
      expect(convertRes.ok()).toBe(true);
      const convertBody = (await convertRes.json().catch(() => null)) as {
        data?: {
          companyId?: string;
          contactId?: string;
          dealId?: string;
          company?: { id?: string };
          contact?: { id?: string };
          deal?: { id?: string };
        };
      } | null;
      convertedIds = {
        companyId:
          convertBody?.data?.companyId ?? convertBody?.data?.company?.id ?? null,
        contactId:
          convertBody?.data?.contactId ?? convertBody?.data?.contact?.id ?? null,
        dealId: convertBody?.data?.dealId ?? convertBody?.data?.deal?.id ?? null,
      };

      await expect(wizard).toContainText(/Lead converted successfully/i);
    } finally {
      const cleanupPaths: string[] = [];
      if (convertedIds.dealId) {
        cleanupPaths.push(
          `/api/workspaces/${tenantId}/deals/${convertedIds.dealId}`,
        );
      }
      if (convertedIds.contactId) {
        cleanupPaths.push(
          `/api/workspaces/${tenantId}/contacts/${convertedIds.contactId}`,
        );
      }
      if (convertedIds.companyId) {
        cleanupPaths.push(
          `/api/workspaces/${tenantId}/companies/${convertedIds.companyId}`,
        );
      }
      if (leadId) {
        cleanupPaths.push(`/api/workspaces/${tenantId}/leads/${leadId}`);
      }
      await apiDeleteAll(page, cleanupPaths);
    }
  });

  test("Deals: create -> block Close Lost without lostReason -> close with reason -> Toast Undo -> cleanup", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    const dealTitle = `QA-Deal-${RUN_ID}`;
    let dealId: string | null = null;

    try {
      await page.goto("/deals?new=1");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.locator("#create-deal-stage option").first(),
      ).toBeAttached();
      await dialog.getByLabel(/Title/i).fill(dealTitle);
      await dialog.getByLabel(/Value/i).fill("4500");
      const createDealPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/deals") && res.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: /Create deal/i }).click();
      const createDealRes = await createDealPromise;
      expect(createDealRes.ok()).toBe(true);
      const createDealBody = (await createDealRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      dealId = createDealBody?.data?.id ?? null;
      expect(dealId).toBeTruthy();

      const drawer = page.getByTestId("deal-detail-drawer");
      await expect(drawer).toBeVisible();

      // Select Closed Lost stage and trigger move
      const stageSelect = drawer.locator("#drawer-deal-stage");
      await expect(stageSelect).toBeVisible();
      const lostOptionValue = await stageSelect.evaluate((el) => {
        const select = el as HTMLSelectElement;
        const opt = Array.from(select.options).find((o) =>
          /lost/i.test(o.textContent ?? ""),
        );
        return opt?.value ?? "";
      });
      expect(lostOptionValue).toBeTruthy();
      await stageSelect.selectOption(lostOptionValue);
      await drawer.getByRole("button", { name: /^Move$/i }).click();

      const validationDialog = page.getByTestId("close-stage-validation-dialog");
      await expect(validationDialog).toBeVisible();

      // Attempt submit without lostReason -> blocked by validation
      await page.getByTestId("confirm-close-stage-move").click();
      await expect(validationDialog).toBeVisible();
      await expect(validationDialog.locator("#close-lost-reason")).toBeVisible();

      // Provide lostReason and submit
      await validationDialog
        .locator("#close-lost-reason")
        .fill("QA budget freeze");
      await page.getByTestId("confirm-close-stage-move").click();
      await expect(validationDialog).toBeHidden();

      const undoToast = page
        .getByTestId("toast-item")
        .filter({ hasText: "Undo" })
        .first();
      await expect(undoToast).toBeVisible();
      await undoToast.getByRole("button", { name: "Undo" }).click();
      await expect(
        page
          .getByTestId("toast-item")
          .filter({ hasText: /Moved|Restored|Undid/i })
          .first(),
      ).toBeVisible();
    } finally {
      if (dealId) {
        await apiDeleteAll(page, [`/api/workspaces/${tenantId}/deals/${dealId}`]);
      }
    }
  });

  test("Activities & Tasks: create task -> Complete -> Toast Undo -> Snooze 3d -> Toast Undo -> cleanup", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    const taskTitle = `QA-Task-${RUN_ID}`;
    let taskId: string | null = null;

    try {
      await page.goto("/activities?new=1");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.locator("#create-task-title").fill(taskTitle);
      const createPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/tasks") && res.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: /Create task/i }).click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBe(true);
      const createBody = (await createRes.json().catch(() => null)) as {
        data?: { id?: string };
      } | null;
      taskId = createBody?.data?.id ?? null;
      expect(taskId).toBeTruthy();

      await page.goto("/activities?filter=all");
      const row = page
        .getByTestId("tasks-table")
        .locator("tbody tr")
        .filter({ hasText: taskTitle })
        .first();
      await expect(row).toBeVisible();
      await row.click();

      const drawer = page.getByTestId("activity-task-detail-drawer");
      await expect(drawer).toBeVisible();

      // Complete -> Toast Undo
      await drawer.getByRole("button", { name: /Mark completed/i }).click();
      const completeToast = page
        .getByTestId("toast-item")
        .filter({ hasText: "Undo" })
        .first();
      await expect(completeToast).toBeVisible();
      await completeToast.getByRole("button", { name: "Undo" }).click();

      const restoredRow = page
        .getByTestId("tasks-table")
        .locator("tbody tr")
        .filter({ hasText: taskTitle })
        .first();
      await expect(restoredRow).toBeVisible();
      await expect(
        restoredRow.getByRole("button", { name: "Snooze 3d" }),
      ).toBeVisible();

      // Snooze 3d -> Toast Undo
      await restoredRow.getByRole("button", { name: "Snooze 3d" }).click();
      const snoozeToast = page
        .getByTestId("toast-item")
        .filter({ hasText: /snoozed/i })
        .filter({ hasText: "Undo" })
        .first();
      await expect(snoozeToast).toBeVisible();
      await snoozeToast.getByRole("button", { name: "Undo" }).click();
      await expect(restoredRow).toBeVisible();
    } finally {
      if (taskId) {
        await apiDeleteAll(page, [`/api/workspaces/${tenantId}/tasks/${taskId}`]);
      }
    }
  });

  test("Custom Fields: verify usageCount renders and Archive dialog displays usage count", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const tenantId = cachedTenantId;
    await page.goto("/settings/custom-fields");
    await expect(
      page.getByRole("heading", { name: "Custom Fields" }),
    ).toBeVisible();

    const table = page.getByTestId("custom-fields-table");
    await expect(table).toBeVisible();
    let createdFieldId: string | null = null;

    try {
      const hasRows = await table
        .locator("tbody tr")
        .first()
        .isVisible({ timeout: 5_000 })
        .catch(() => false);
      if (!hasRows) {
        await page.getByRole("button", { name: /New Field/i }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByLabel(/Label/i).fill(`QA Field ${RUN_ID}`);
        const createPromise = page.waitForResponse(
          (res) =>
            res.url().includes("/custom-fields") &&
            res.request().method() === "POST",
        );
        await dialog.getByRole("button", { name: /Create field/i }).click();
        const res = await createPromise;
        const body = (await res.json().catch(() => null)) as {
          data?: { id?: string };
        } | null;
        createdFieldId = body?.data?.id ?? null;
        await expect(table.locator("tbody tr").first()).toBeVisible();
      }

      await table.locator("tbody tr").first().click();
      const drawer = page.getByTestId("custom-field-detail-drawer");
      await expect(drawer).toBeVisible();
      await expect(drawer).toContainText(/Used on [\d,]+ records?/i);

      await drawer.getByRole("button", { name: /Archive field/i }).click();
      const archiveDialog = page.getByTestId("archive-custom-field-dialog");
      await expect(archiveDialog).toBeVisible();
      await expect(archiveDialog).toContainText(/Used on [\d,]+ records?/i);
      await archiveDialog.getByRole("button", { name: "Cancel" }).click();
    } finally {
      if (createdFieldId) {
        await apiDeleteAll(page, [
          `/api/workspaces/${tenantId}/custom-fields/${createdFieldId}`,
        ]);
      }
    }
  });

  test("Settings: verify 4 General sections render and saving fires Toast (reversible)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Workspace Settings" }),
    ).toBeVisible();

    for (const section of [
      "General",
      "Localization",
      "Security & Access",
      "Appearance",
    ] as const) {
      await expect(
        page.getByRole("heading", { name: section, exact: true }),
      ).toBeVisible();
    }

    const checkbox = page.locator("#rep-csv-export");
    const initialChecked = await checkbox.isChecked();
    await checkbox.setChecked(!initialChecked);

    const saveBtn = page.getByRole("button", { name: /Save changes/i });
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();

    await expect(
      page
        .getByTestId("toast-item")
        .filter({ hasText: "Workspace settings saved" })
        .first(),
    ).toBeVisible();

    // Restore original setting
    await checkbox.setChecked(initialChecked);
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();
    await expect(
      page
        .getByTestId("toast-item")
        .filter({ hasText: "Workspace settings saved" })
        .first(),
    ).toBeVisible();
  });
});
