import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import {
  closeDatabasePool,
  getDatabasePool,
  resolveDatabaseConnectionString,
} from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({
    email,
    password: TEST_DEMO_PASSWORD,
  });
  expect(res.status).toBe(200);
  const csrfToken = res.body.csrfToken as string;
  return { agent, csrfToken, user: res.body.user as { userId: string; role: string } };
}

describe("Assessment 02 Financial REST APIs integration tests (isolated local test DB)", () => {
  const app = createApp();

  beforeAll(async () => {
    const connStr = resolveDatabaseConnectionString(true);
    if (!connStr) {
      throw new Error("TEST_DATABASE_URL must be configured for integration tests");
    }
    const hostname = new URL(connStr).hostname;
    if (hostname !== "localhost" && hostname !== "127.0.0.1") {
      throw new Error(`Refusing to run destructive test setup on non-local host: ${hostname}`);
    }

    await runMigrations({ direction: "up", useTestDb: true });

    const pool = getDatabasePool()!;
    await pool.query(`
      TRUNCATE TABLE
        fincore.audit_logs,
        fincore.disputes,
        fincore.reversals,
        fincore.refunds,
        fincore.payment_intents,
        fincore.ledger_entries,
        fincore.transactions,
        fincore.beneficiaries,
        fincore.wallets,
        fincore.customer_profiles,
        fincore.accounts,
        fincore.users
      RESTART IDENTITY CASCADE
    `);

    await runSeed({ useTestDb: true, password: TEST_DEMO_PASSWORD });
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it("supports account and wallet APIs with strict customer ownership and staff visibility", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const priya = await loginAs(app, "priya.customer@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");

    const acctRes = await aarav.agent.get("/api/v1/accounts/me");
    expect(acctRes.status).toBe(200);
    expect(acctRes.body.simulatedPlatform).toBe(true);
    expect(acctRes.body.account).toMatchObject({
      accountType: "customer_wallet",
      normalBalance: "credit",
      currency: "INR",
      walletCode: "FCW-100001",
    });

    const aaravWalletsRes = await aarav.agent.get("/api/v1/wallets");
    expect(aaravWalletsRes.status).toBe(200);
    expect(aaravWalletsRes.body.wallets).toHaveLength(1);
    const aaravWalletId = aaravWalletsRes.body.wallets[0].id as string;

    const priyaWalletsRes = await priya.agent.get("/api/v1/wallets");
    expect(priyaWalletsRes.status).toBe(200);
    const priyaWalletId = priyaWalletsRes.body.wallets[0].id as string;

    // Customer reading own wallet succeeds; reading another customer's wallet fails with 403
    const ownWallet = await aarav.agent.get(`/api/v1/wallets/${aaravWalletId}`);
    expect(ownWallet.status).toBe(200);
    expect(ownWallet.body.wallet.walletCode).toBe("FCW-100001");

    const otherWallet = await aarav.agent.get(`/api/v1/wallets/${priyaWalletId}`);
    expect(otherWallet.status).toBe(403);
    expect(otherWallet.body.error.code).toBe("FORBIDDEN");

    // Staff can list and inspect wallets
    const staffWallets = await analyst.agent.get("/api/v1/wallets");
    expect(staffWallets.status).toBe(200);
    expect(staffWallets.body.wallets.length).toBeGreaterThanOrEqual(2);

    const staffInspect = await analyst.agent.get(`/api/v1/wallets/${priyaWalletId}`);
    expect(staffInspect.status).toBe(200);
    expect(staffInspect.body.wallet.id).toBe(priyaWalletId);

    // Beneficiary GET /:id and Dispute GET /:id
    const benList = await aarav.agent.get("/api/v1/beneficiaries");
    expect(benList.status).toBe(200);
    const firstBenId = benList.body.beneficiaries[0].id as string;
    const benDetail = await aarav.agent.get(`/api/v1/beneficiaries/${firstBenId}`);
    expect(benDetail.status).toBe(200);
    expect(benDetail.body.beneficiary.id).toBe(firstBenId);

    const otherBen = await priya.agent.get(`/api/v1/beneficiaries/${firstBenId}`);
    expect(otherBen.status).toBe(404);
  });

  it("handles payment intent creation, idempotency, ownership, cancel transitions, and zero balance mutation", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const priya = await loginAs(app, "priya.customer@fincore.demo");

    const beforeWallet = await aarav.agent.get("/api/v1/wallets/me");
    const initialBalance = beforeWallet.body.wallet.balancePaise as string;

    // Invalid amount rejected
    const badAmount = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "-500",
        currency: "INR",
        idempotencyKey: "pi-invalid-1",
      });
    expect(badAmount.status).toBe(400);

    // Create valid pending payment intent
    const createRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "50000",
        currency: "INR",
        idempotencyKey: "pi-valid-1",
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.simulatedPlatform).toBe(true);
    expect(createRes.body.providerIntegrationPending).toBe(true);
    expect(createRes.body.paymentIntent).toMatchObject({
      amountPaise: "50000",
      currency: "INR",
      status: "pending",
      provider: "razorpay_sandbox_pending",
    });
    const intentId = createRes.body.paymentIntent.id as string;

    // Balance must NOT be credited
    const afterWallet = await aarav.agent.get("/api/v1/wallets/me");
    expect(afterWallet.body.wallet.balancePaise).toBe(initialBalance);

    // Idempotent replay
    const replayRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "50000",
        currency: "INR",
        idempotencyKey: "pi-valid-1",
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(replayRes.body.paymentIntent.id).toBe(intentId);

    // Idempotency payload mismatch -> 409
    const conflictRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "60000",
        currency: "INR",
        idempotencyKey: "pi-valid-1",
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Cross-customer access forbidden
    const crossGet = await priya.agent.get(`/api/v1/payment-intents/${intentId}`);
    expect(crossGet.status).toBe(403);

    const crossCancel = await priya.agent
      .post(`/api/v1/payment-intents/${intentId}/cancel`)
      .set("x-csrf-token", priya.csrfToken);
    expect(crossCancel.status).toBe(403);

    // Cancel pending intent
    const cancelRes = await aarav.agent
      .post(`/api/v1/payment-intents/${intentId}/cancel`)
      .set("x-csrf-token", aarav.csrfToken);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.paymentIntent.status).toBe("cancelled");

    // Re-cancelling cancelled intent -> 409 invalid state transition
    const secondCancel = await aarav.agent
      .post(`/api/v1/payment-intents/${intentId}/cancel`)
      .set("x-csrf-token", aarav.csrfToken);
    expect(secondCancel.status).toBe(409);
    expect(secondCancel.body.error.code).toBe("INVALID_PAYMENT_INTENT_TRANSITION");
  });

  it("enforces finance_admin-only refunds and reversals, balanced ledger postings, and over-refund/reversal guards", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");
    const priya = await loginAs(app, "priya.customer@fincore.demo");

    // Create beneficiary for Priya -> Aarav and execute two transfers for testing
    const aaravBeneficiaries = await aarav.agent.get("/api/v1/beneficiaries");
    const priyaBenId = aaravBeneficiaries.body.beneficiaries.find(
      (b: { walletCode: string }) => b.walletCode === "FCW-100002"
    ).id as string;

    // Transfer 1: Aarav -> Priya ₹500.00 (50000 paise) for partial & excess refund tests
    const xfer1 = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        beneficiaryId: priyaBenId,
        amountPaise: "50000",
        description: "=1+1 Safe Formula Description",
        idempotencyKey: "a02-xfer-refund-target",
      });
    expect(xfer1.status).toBe(201);
    const txForRefundId = xfer1.body.transaction.id as string;

    // Transfer 2: Aarav -> Priya ₹300.00 (30000 paise) for full reversal test
    const xfer2 = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        beneficiaryId: priyaBenId,
        amountPaise: "30000",
        description: "Transfer to reverse",
        idempotencyKey: "a02-xfer-reverse-target",
      });
    expect(xfer2.status).toBe(201);
    const txForReverseId = xfer2.body.transaction.id as string;

    // Customer & non-finance-admin staff rejected from refund/reversal
    const custRefund = await aarav.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        originalTransactionId: txForRefundId,
        amountPaise: "20000",
        reason: "Customer cannot self-refund",
        idempotencyKey: "unauth-refund-1",
      });
    expect(custRefund.status).toBe(403);

    const analystReverse = await analyst.agent
      .post(`/api/v1/transactions/${txForReverseId}/reverse`)
      .set("x-csrf-token", analyst.csrfToken)
      .send({
        reason: "Operations analyst lacks finance_admin privilege",
        idempotencyKey: "unauth-rev-1",
      });
    expect(analystReverse.status).toBe(403);

    // Finance Admin executes Partial Refund 1: ₹200.00 (20000 paise)
    const ref1 = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: txForRefundId,
        amountPaise: "20000",
        reason: "Partial refund tranche 1",
        idempotencyKey: "fa-ref-1",
      });
    expect(ref1.status).toBe(201);
    expect(ref1.body.refund.amountPaise).toBe("20000");

    // Replaying same refund idempotency key returns 200 and does NOT double-credit
    const ref1Replay = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: txForRefundId,
        amountPaise: "20000",
        reason: "Partial refund tranche 1",
        idempotencyKey: "fa-ref-1",
      });
    expect(ref1Replay.status).toBe(200);
    expect(ref1Replay.body.idempotentReplay).toBe(true);

    // Partial Refund 2: ₹300.00 (completes full ₹500.00 refund)
    const ref2 = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: txForRefundId,
        amountPaise: "30000",
        reason: "Partial refund tranche 2",
        idempotencyKey: "fa-ref-2",
      });
    expect(ref2.status).toBe(201);

    // Excess Refund 3 rejected (409 REFUND_EXCEEDS_ORIGINAL)
    const refExcess = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: txForRefundId,
        amountPaise: "100",
        reason: "Should exceed original",
        idempotencyKey: "fa-ref-excess",
      });
    expect(refExcess.status).toBe(409);
    expect(refExcess.body.error.code).toBe("REFUND_EXCEEDS_ORIGINAL");

    // Cannot reverse an already-refunded transaction
    const reverseAfterRefund = await financeAdmin.agent
      .post(`/api/v1/transactions/${txForRefundId}/reverse`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        reason: "Attempt reverse after refund",
        idempotencyKey: "fa-rev-after-ref",
      });
    expect(reverseAfterRefund.status).toBe(409);
    expect(reverseAfterRefund.body.error.code).toBe("CANNOT_REVERSE_REFUNDED_TRANSACTION");

    // Finance Admin executes Reversal on Transfer 2
    const aaravBeforeRev = BigInt(
      (await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );
    const priyaBeforeRev = BigInt(
      (await priya.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );

    const revRes = await financeAdmin.agent
      .post(`/api/v1/transactions/${txForReverseId}/reverse`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        reason: "Full operational reversal",
        idempotencyKey: "fa-rev-1",
      });
    expect(revRes.status).toBe(201);
    expect(revRes.body.reversal.amountPaise).toBe("30000");

    const aaravAfterRev = BigInt(
      (await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );
    const priyaAfterRev = BigInt(
      (await priya.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );
    expect(aaravAfterRev - aaravBeforeRev).toBe(BigInt(30000));
    expect(priyaBeforeRev - priyaAfterRev).toBe(BigInt(30000));

    // Duplicate reversal rejected (409 ALREADY_REVERSED)
    const revDup = await financeAdmin.agent
      .post(`/api/v1/transactions/${txForReverseId}/reverse`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        reason: "Duplicate reversal",
        idempotencyKey: "fa-rev-2",
      });
    expect(revDup.status).toBe(409);
    expect(revDup.body.error.code).toBe("ALREADY_REVERSED");

    // Cannot refund a reversed transaction (409 ALREADY_REVERSED)
    const refAfterRev = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: txForReverseId,
        amountPaise: "1000",
        reason: "Should fail after reversal",
        idempotencyKey: "fa-ref-after-rev",
      });
    expect(refAfterRev.status).toBe(409);
    expect(refAfterRev.body.error.code).toBe("ALREADY_REVERSED");

    // Global ledger balance invariant across every entry
    const pool = getDatabasePool()!;
    const sumRes = await pool.query<{ debits: string; credits: string }>(`
      SELECT
        COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0)::text AS debits,
        COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0)::text AS credits
      FROM fincore.ledger_entries
    `);
    expect(sumRes.rows[0].debits).toBe(sumRes.rows[0].credits);

    // Operations transaction monitoring exposes refundedPaise and isReversed
    const opsTx = await financeAdmin.agent.get("/api/v1/operations/transactions?limit=50");
    expect(opsTx.status).toBe(200);
    const monitoredRefunded = opsTx.body.transactions.find(
      (t: { id: string }) => t.id === txForRefundId
    );
    expect(monitoredRefunded.refundedPaise).toBe("50000");
    expect(monitoredRefunded.isReversed).toBe(false);

    const monitoredReversed = opsTx.body.transactions.find(
      (t: { id: string }) => t.id === txForReverseId
    );
    expect(monitoredReversed.isReversed).toBe(true);
  });

  it("enforces insufficient recipient balance check on refund and rolls back cleanly", async () => {
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");

    // Create a fresh customer with 0 balance, transfer 5000 paise to them, have them transfer 4000 away,
    // leaving 1000 paise, then verify refund of 5000 fails with 400 INSUFFICIENT_FUNDS.
    const lowBalAgent = request.agent(app);
    const reg = await lowBalAgent.post("/api/v1/auth/register").send({
      email: "lowbal.a02@fincore.demo",
      password: TEST_DEMO_PASSWORD,
      fullName: "Low Balance Recipient",
    });
    expect(reg.status).toBe(201);
    const lowBalCsrf = reg.body.csrfToken as string;
    const lowBalWalletCode = reg.body.wallet.walletCode as string;

    const addBen = await aarav.agent
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ walletCode: lowBalWalletCode, nickname: "LowBal" });
    expect(addBen.status).toBe(201);

    const xferToLowBal = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        beneficiaryId: addBen.body.beneficiary.id,
        amountPaise: "5000",
        idempotencyKey: "a02-lowbal-in",
      });
    expect(xferToLowBal.status).toBe(201);

    // LowBal adds Aarav as beneficiary and sends 4000 paise out
    const addAarav = await lowBalAgent
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", lowBalCsrf)
      .send({ walletCode: "FCW-100001", nickname: "Aarav" });
    expect(addAarav.status).toBe(201);

    const spend = await lowBalAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", lowBalCsrf)
      .send({
        beneficiaryId: addAarav.body.beneficiary.id,
        amountPaise: "4000",
        idempotencyKey: "a02-lowbal-out",
      });
    expect(spend.status).toBe(201);

    // Finance admin refund of full 5000 fails because LowBal only has 1000 paise left
    const failedRefund = await financeAdmin.agent
      .post("/api/v1/refunds")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({
        originalTransactionId: xferToLowBal.body.transaction.id,
        amountPaise: "5000",
        reason: "Recipient lacks funds test",
        idempotencyKey: "a02-lowbal-refund-fail",
      });
    expect(failedRefund.status).toBe(400);
    expect(failedRefund.body.error.code).toBe("INSUFFICIENT_FUNDS");

    const lowBalWalletAfter = await lowBalAgent.get("/api/v1/wallets/me");
    expect(lowBalWalletAfter.body.wallet.balancePaise).toBe("1000");
  });

  it("delivers accurate running-balance statements, CSV export formula protection, and consistent JSON errors", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const priya = await loginAs(app, "priya.customer@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");

    // Full statement for Aarav
    const stmtRes = await aarav.agent.get("/api/v1/statements?limit=100");
    expect(stmtRes.status).toBe(200);
    expect(stmtRes.body.statement.openingBalancePaise).toBe("0");
    expect(stmtRes.body.statement.closingBalancePaise).toBe(
      stmtRes.body.statement.currentAccountBalancePaise
    );

    const lastEntry = stmtRes.body.entries[stmtRes.body.entries.length - 1];
    expect(lastEntry.runningBalancePaise).toBe(stmtRes.body.statement.closingBalancePaise);

    // Invalid date range rejected
    const badRange = await aarav.agent.get("/api/v1/statements?fromDate=2026-12-10&toDate=2026-12-01");
    expect(badRange.status).toBe(400);
    expect(badRange.body.error.code).toBe("INVALID_DATE_RANGE");

    // Customer cannot view another customer's wallet statement
    const priyaWallet = await priya.agent.get("/api/v1/wallets/me");
    const priyaWalletId = priyaWallet.body.wallet.id as string;
    const crossStmt = await aarav.agent.get(`/api/v1/statements?walletId=${priyaWalletId}`);
    expect(crossStmt.status).toBe(403);

    // Staff can inspect Priya's wallet statement
    const staffStmt = await analyst.agent.get(`/api/v1/statements?walletId=${priyaWalletId}`);
    expect(staffStmt.status).toBe(200);
    expect(staffStmt.body.statement.walletId).toBe(priyaWalletId);

    // CSV export includes formula-neutralized prefix `'=1+1` -> `"'=1+1..."`
    const csvRes = await aarav.agent.get("/api/v1/statements/export");
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("Transaction Reference");
    expect(csvRes.text).toContain("'=1+1 Safe Formula Description");

    // Malformed JSON error shape consistency
    const badJsonRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .set("Content-Type", "application/json")
      .send('{"amountPaise":');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.error.code).toBe("INVALID_JSON");
    expect(typeof badJsonRes.body.error.requestId).toBe("string");

    // OpenAPI spec exposes Assessment 02 endpoints
    const openapiRes = await request(app).get("/api/openapi.json");
    expect(openapiRes.status).toBe(200);
    expect(openapiRes.body.paths["/api/v1/payment-intents"]).toBeDefined();
    expect(openapiRes.body.paths["/api/v1/refunds"]).toBeDefined();
    expect(openapiRes.body.paths["/api/v1/transactions/{id}/reverse"]).toBeDefined();
    expect(openapiRes.body.paths["/api/v1/statements"]).toBeDefined();
    expect(openapiRes.body.paths["/api/v1/statements/export"]).toBeDefined();
  });
});
