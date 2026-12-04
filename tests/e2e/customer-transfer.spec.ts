import { expect, test } from "@playwright/test";

const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? process.env.DEMO_USER_PASSWORD ?? "E2eDemoPassword123!";

test.describe("FinCore Customer Journey E2E", () => {
  test("Login -> View Wallet -> Add/Select Beneficiary -> Transfer Simulated Funds -> Verify Transaction History", async ({
    page,
  }) => {
    // 1. Login as seeded customer Aarav Sharma
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in to FinCore" })).toBeVisible();

    await page.getByLabel("Email Address").fill("aarav.customer@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();

    await page.waitForURL("**/customer");
    await expect(page.getByText(/Welcome back, Aarav Sharma/i)).toBeVisible();

    // 2. View Wallet
    await page.getByRole("link", { name: "Wallet" }).click();
    await page.waitForURL("**/customer/wallet");
    await expect(page.getByText("Wallet FCW-100001")).toBeVisible();

    // 3. View / Verify Beneficiary
    await page.getByRole("link", { name: "Beneficiaries" }).click();
    await page.waitForURL("**/customer/beneficiaries");
    await expect(page.getByText("FCW-100002")).toBeVisible();

    // 4. Transfer Simulated Funds
    await page.getByRole("link", { name: "Send Money" }).click();
    await page.waitForURL("**/customer/send");

    const select = page.getByLabel("Recipient Beneficiary");
    const firstOptionValue = await select.locator("option").nth(1).getAttribute("value");
    expect(firstOptionValue).toBeTruthy();
    await select.selectOption(firstOptionValue!);

    const uniqueMemo = `E2E transfer ${Date.now()}`;
    await page.getByLabel("Amount (INR — Simulated)").fill("125.50");
    await page.getByLabel("Description (Optional)").fill(uniqueMemo);
    await page.getByRole("button", { name: "Review Transfer" }).click();

    await expect(page.getByText("Review & Confirm Transfer")).toBeVisible();
    await expect(page.getByText("₹125.50")).toBeVisible();
    await page.getByRole("button", { name: /Confirm & Send/i }).click();

    await expect(page.getByText("Simulated Transfer Completed")).toBeVisible();

    // 5. Verify Transaction History
    await page.getByRole("link", { name: "View Transaction History" }).click();
    await page.waitForURL("**/customer/transactions");
    await expect(page.getByText(uniqueMemo)).toBeVisible();
  });
});
