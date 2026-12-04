import { expect, test } from "@playwright/test";

const DEMO_PASSWORD =
  process.env.E2E_DEMO_PASSWORD ?? process.env.DEMO_USER_PASSWORD ?? "E2eDemoPassword123!";

async function loginToOperations(page: import("@playwright/test").Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL("**/operations");
}

test.describe("FinCore All-Roles Dashboards, Holds & Settlements E2E", () => {
  test("Customer logs in and loads Customer Dashboard cleanly", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/login");
    await page.getByLabel("Email Address").fill("aarav.customer@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL("**/customer");
    await expect(page.getByText(/Welcome back, Aarav Sharma/i)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Support Agent sees Support Console and gets clean Access Restricted on Risk Alerts", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await loginToOperations(page, "support.agent@fincore.demo");
    await expect(page.getByText("Support Console").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Support Agent Overview" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Dispute Queue", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Risk Alerts" })).not.toBeVisible();

    await page.goto("/operations/risk-alerts");
    await expect(page.getByText("Access Restricted for Your Role")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Operations Analyst views Read-Only Disputes, Holds & Settlements, Reports Charts, and NO Reversal buttons", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await loginToOperations(page, "ops.analyst@fincore.demo");
    await expect(page.getByText("Operations Analyst Console").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Operations Analyst Overview" })).toBeVisible();

    await page.goto("/operations/disputes");
    await expect(page.getByText(/Read-only access for Operations Analyst/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Resolve" })).not.toBeVisible();

    await page.goto("/operations/transactions");
    await expect(page.getByRole("button", { name: "Reverse" })).not.toBeVisible();

    await page.goto("/operations/finance");
    await expect(
      page.getByRole("heading", { name: /Reconciliation, Holds & Settlements \(Read-Only\)/i })
    ).toBeVisible();
    await expect(page.getByText("BALANCED")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create Hold" })).not.toBeVisible();

    await page.goto("/operations/reports");
    await expect(
      page.getByRole("img", { name: /Daily completed transaction volume chart/i })
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Platform Administrator sees Platform Console, Users & Audit, and is blocked from Transactions", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await loginToOperations(page, "platform.admin@fincore.demo");
    await expect(page.getByText("Platform Administration Console").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Platform Overview" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Users & Role Access" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Security Audit & Health" })).toBeVisible();

    await page.goto("/operations/transactions");
    await expect(page.getByText("Access Restricted for Your Role")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Finance Administrator loads Overview, Python Simulator, and Holds & Settlements without errors and performs Create/Release Hold", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await loginToOperations(page, "finance.admin@fincore.demo");
    await expect(page.getByText("Finance Administration Console").first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Finance Administration Overview" })
    ).toBeVisible();
    await expect(page.getByText(/Python FastAPI Decimal Simulation/i)).toBeVisible();

    await page.getByRole("button", { name: "Run Decimal Sim" }).click();
    await expect(page.getByText(/Fee Breakdown/i)).toBeVisible();

    // Navigate to Holds & Settlements page directly via sidebar
    await page.getByRole("link", { name: "Holds & Settlements" }).click();
    await page.waitForURL("**/operations/finance");
    await expect(
      page.getByRole("heading", { name: /Holds, Settlements & Reconciliation/i })
    ).toBeVisible();
    await expect(page.getByText("BALANCED")).toBeVisible();
    await expect(page.getByText(/Customer Wallet Balances/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Create Hold" })).toBeVisible();

    // Create a small hold on Aarav's wallet and release it cleanly
    await page.getByLabel("Source Customer Wallet").selectOption({ index: 1 });
    await page.getByLabel("Amount (INR)").fill("10.00");
    await page.getByLabel("Reason").fill("Playwright hold verification");
    await page.getByRole("button", { name: "Create Hold" }).click();
    await expect(page.getByText(/Funds hold placed/i)).toBeVisible();
    await expect(page.getByText(/Playwright hold verification/i).first()).toBeVisible();

    await page.getByRole("button", { name: "Release Hold" }).first().click();
    await expect(page.getByText(/Hold release completed/i)).toBeVisible();
    expect(errors).toEqual([]);
  });
});
