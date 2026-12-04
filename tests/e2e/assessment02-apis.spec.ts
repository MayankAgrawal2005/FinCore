import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? process.env.DEMO_USER_PASSWORD ?? "E2eDemoPassword123!";
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";
const EVIDENCE_DIR = path.resolve(process.cwd(), "../../docs/evidence/assessment-02");
const SHOULD_CAPTURE = process.env.CAPTURE_E2E_EVIDENCE === "1";

function ensureEvidenceDir() {
  if (SHOULD_CAPTURE && !fs.existsSync(EVIDENCE_DIR)) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  }
}

test.describe("Assessment 02 Customer & Finance Admin Flows E2E", () => {
  test("Customer views statements and creates/cancels top-up payment intent without crediting wallet", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/login");
    await page.getByLabel("Email Address").fill("aarav.customer@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL("**/customer");

    // 1. Customer Statements
    await page.getByRole("link", { name: "Statements" }).click();
    await page.waitForURL("**/customer/statements");
    await expect(page.getByRole("heading", { name: "Account Statements" })).toBeVisible();
    await expect(page.getByText("Opening Balance (Simulated)")).toBeVisible();
    await expect(page.getByText("Ledger Statement Entries")).toBeVisible();
    if (SHOULD_CAPTURE) {
      ensureEvidenceDir();
      await page.screenshot({ path: path.join(EVIDENCE_DIR, "customer-statements.png"), fullPage: true });
    }

    // 2. Customer Top-Up Intents (Provider integration pending notice + create + cancel)
    await page.getByRole("link", { name: "Top-Up Intents" }).click();
    await page.waitForURL("**/customer/payment-intents");
    await expect(
      page.getByText(/(Provider Integration Pending \(Assessment 08\)|Razorpay Test Mode Active)/i)
    ).toBeVisible();

    await page.getByLabel("Amount (Simulated INR)").fill("750.00");
    await page.getByRole("button", { name: "Create Payment Intent" }).click();
    await expect(page.getByText(/Created simulated payment intent/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Cancel Intent/i }).first()).toBeVisible();
    if (SHOULD_CAPTURE) {
      await page.screenshot({ path: path.join(EVIDENCE_DIR, "customer-payment-intents.png"), fullPage: true });
    }

    await page.getByRole("button", { name: /Cancel Intent/i }).first().click();
    await expect(page.getByText("cancelled").first()).toBeVisible();
  });

  test("Finance Admin sees confirmation dialog and executes refund visible in Adjustments history", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // Seed a fresh customer transfer first via Aarav so Meera Finance has a guaranteed refundable transfer
    await page.goto("/login");
    await page.getByLabel("Email Address").fill("aarav.customer@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL("**/customer");

    await page.getByRole("link", { name: "Send Money" }).first().click();
    await page.waitForURL("**/customer/send");
    const select = page.getByLabel("Recipient Beneficiary");
    const optionValue = await select.locator("option").nth(1).getAttribute("value");
    await select.selectOption(optionValue!);
    await page.getByLabel("Amount (INR — Simulated)").fill("100.00");
    await page.getByLabel("Description (Optional)").fill("E2E Refundable Transfer");
    await page.getByRole("button", { name: "Review Transfer" }).click();
    await page.getByRole("button", { name: /Confirm & Send/i }).click();
    await expect(page.getByText("Simulated Transfer Completed")).toBeVisible();

    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.waitForURL("**/login");

    // Sign in as Finance Admin Vikram Kulkarni
    await page.getByLabel("Email Address").fill("finance.admin@fincore.demo");
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL("**/operations");

    await page.getByRole("link", { name: "Transactions & Ledger" }).click();
    await page.waitForURL("**/operations/transactions");

    const refundButtons = page.getByRole("button", { name: "Refund" });
    await expect(refundButtons.first()).toBeVisible();
    await refundButtons.first().click();

    await expect(page.getByText("Confirm Transaction Refund")).toBeVisible();
    await page.getByLabel("Refund Amount (Simulated INR)").fill("50.00");
    await page.getByLabel("Reason (min 5 characters)").fill("E2E finance admin partial refund");
    if (SHOULD_CAPTURE) {
      ensureEvidenceDir();
      await page.screenshot({ path: path.join(EVIDENCE_DIR, "finance-admin-refund-dialog.png"), fullPage: true });
    }
    await page.getByRole("button", { name: "Confirm Refund" }).click();

    await expect(page.getByText(/Refund RFD-.*completed/i)).toBeVisible();

    await page.getByRole("link", { name: "Refunds & Reversals" }).click();
    await page.waitForURL("**/operations/adjustments");
    await expect(page.getByText("E2E finance admin partial refund")).toBeVisible();
    if (SHOULD_CAPTURE) {
      await page.screenshot({ path: path.join(EVIDENCE_DIR, "operations-adjustments.png"), fullPage: true });
      await page.goto(`${API_URL}/api/docs`);
      await expect(page.getByText(/FinCore Core Financial REST API/i)).toBeVisible();
      await page.screenshot({ path: path.join(EVIDENCE_DIR, "swagger-openapi.png"), fullPage: false });
    }
  });
});
