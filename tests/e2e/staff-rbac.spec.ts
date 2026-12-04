import { expect, test } from "@playwright/test";

const DEMO_PASSWORD =
  process.env.E2E_DEMO_PASSWORD ?? process.env.DEMO_USER_PASSWORD ?? "E2eDemoPassword123!";

async function loginToOperations(page: import("@playwright/test").Page, email: string) {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL("**/operations");
}

test.describe("FinCore All-Roles Dashboards, Holds & Settlements E2E", () => {
  test("Customer logs in and loads Customer Dashboard cleanly", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/login", { waitUntil: "networkidle" });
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

  test("Finance Administrator uses Financial Calculator, creates ₹300 hold visible to Customer (blocking over-limit transfer), and releases hold", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await loginToOperations(page, "finance.admin@fincore.demo");
    await expect(page.getByText("Finance Administration Console").first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Finance Administration Overview" })
    ).toBeVisible();
    await expect(page.getByText("Financial Calculator")).toBeVisible();
    await expect(page.getByText(/For estimation purposes only/i)).toBeVisible();

    await page.getByRole("button", { name: "Calculate" }).click();
    await expect(page.getByText("Estimated Transaction Fee")).toBeVisible();
    await expect(page.getByText("Total Amount Including Interest")).toBeVisible();

    // Navigate to Holds & Settlements page and place a ₹300.00 hold on Aarav's wallet (FCW-100001)
    await page.getByRole("link", { name: "Holds & Settlements" }).click();
    await page.waitForURL("**/operations/finance");
    await expect(
      page.getByRole("heading", { name: /Holds, Settlements & Reconciliation/i })
    ).toBeVisible();
    await expect(page.getByText("BALANCED")).toBeVisible();
    await expect(page.getByText(/Customer Wallet Balances/i)).toBeVisible();

    const walletSelect = page.getByLabel("Source Customer Wallet");
    const aaravOptionValue = await walletSelect
      .locator("option", { hasText: "FCW-100001" })
      .getAttribute("value");
    expect(aaravOptionValue).toBeTruthy();
    await walletSelect.selectOption(aaravOptionValue!);
    await page.getByLabel("Amount (INR)").fill("300.00");
    await page.getByLabel("Reason").fill("Playwright cross-session hold test");
    await page.getByRole("button", { name: "Create Hold" }).click();
    await expect(page.getByText(/Funds hold placed/i)).toBeVisible();

    // Sign out Finance Admin and sign in as Customer Aarav
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.waitForURL("**/login");

    await page.getByLabel("Email Address").fill("aarav.customer@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL("**/customer");

    // Verify customer sees Held / Reserved Balance on Dashboard & Wallet (read-only Funds on Hold)
    await expect(page.getByText("Held / Reserved Balance")).toBeVisible();
    await expect(page.getByText("₹300.00").first()).toBeVisible();

    await page.getByRole("link", { name: "Wallet" }).click();
    await page.waitForURL("**/customer/wallet");
    await expect(page.getByRole("heading", { name: "Funds on Hold" })).toBeVisible();
    await expect(page.getByText("Playwright cross-session hold test")).toBeVisible();
    await expect(page.getByRole("button", { name: /Release|Capture|Expire/i })).not.toBeVisible();

    // On Send Money, verify entering the full ₹22,500+ total triggers held-balance warning & disables Review Transfer
    await page.getByRole("link", { name: "Send Money" }).click();
    await page.waitForURL("**/customer/send");
    const benSelect = page.getByLabel("Recipient Beneficiary");
    const firstBenValue = await benSelect.locator("option").nth(1).getAttribute("value");
    await benSelect.selectOption(firstBenValue!);
    await page.getByLabel("Amount (INR — Simulated)").fill("50000.00");
    await expect(page.getByText(/temporarily on hold/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Review Transfer" })).toBeDisabled();

    // Sign back in as Finance Admin and release the hold cleanly
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.waitForURL("**/login");
    await loginToOperations(page, "finance.admin@fincore.demo");
    await page.getByRole("link", { name: "Holds & Settlements" }).click();
    await page.waitForURL("**/operations/finance");
    await page.getByRole("button", { name: "Release Hold" }).first().click();
    await expect(page.getByText(/Hold release completed/i)).toBeVisible();
    expect(errors).toEqual([]);
  });
});
