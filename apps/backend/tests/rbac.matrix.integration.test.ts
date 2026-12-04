import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import {
  closeDatabasePool,
  getDatabasePool,
  resolveDatabaseConnectionString,
} from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";
import { clearRateLimiterStore } from "../src/middleware/rate-limit.js";
import { reconcileLedgerAccounts } from "../src/modules/reconciliation/reconciliation.service.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({
    email,
    password: TEST_DEMO_PASSWORD,
  });
  expect(res.status).toBe(200);
  return {
    agent,
    csrfToken: res.body.csrfToken as string,
    user: res.body.user as { userId: string; email: string; role: string },
  };
}

describe("RBAC Permission Matrix & Role Isolation Regression Suite", () => {
  const app = createApp();

  beforeEach(async () => {
    const connStr = resolveDatabaseConnectionString(true);
    if (!connStr) {
      throw new Error("TEST_DATABASE_URL must be configured");
    }
    await runMigrations({ direction: "up", useTestDb: true });
    const pool = getDatabasePool()!;
    await pool.query(`
      TRUNCATE TABLE
        fincore.notification_jobs,
        fincore.webhook_events,
        fincore.risk_alerts,
        fincore.mfa_challenges,
        fincore.refresh_sessions,
        fincore.audit_logs,
        fincore.disputes,
        fincore.settlements,
        fincore.holds,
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
    clearRateLimiterStore();
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it("enforces strict five-role permissions across financial, dispute, risk, reports, holds, settlements, and admin endpoints", async () => {
    const customer = await loginAs(app, "aarav.customer@fincore.demo");
    const support = await loginAs(app, "support.agent@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");
    const finance = await loginAs(app, "finance.admin@fincore.demo");
    const platform = await loginAs(app, "platform.admin@fincore.demo");

    // Execute a fresh transfer from Aarav to Priya so dispute creation is clean & isolated
    const newTxRes = await customer.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", customer.csrfToken)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "5000",
        description: "RBAC matrix test transfer",
        idempotencyKey: `rbac-xfer-${Date.now()}`,
      });
    expect(newTxRes.status).toBe(201);
    const txId = newTxRes.body.transaction.id as string;

    // Seed a dispute from customer
    const disputeCreate = await customer.agent
      .post("/api/v1/disputes")
      .set("x-csrf-token", customer.csrfToken)
      .send({
        transactionId: txId,
        reason: "Testing strict five-role RBAC enforcement across disputes and refunds.",
      });
    expect(disputeCreate.status).toBe(201);
    const disputeId = disputeCreate.body.dispute.id as string;

    // 1. Operations Overview tailored per staff role, denied for customer
    expect((await customer.agent.get("/api/v1/operations/overview")).status).toBe(403);
    const supportOv = await support.agent.get("/api/v1/operations/overview");
    expect(supportOv.status).toBe(200);
    expect(supportOv.body.overview.supportMetrics).toBeDefined();
    expect(supportOv.body.overview.financeMetrics).toBeUndefined();

    const analystOv = await analyst.agent.get("/api/v1/operations/overview");
    expect(analystOv.status).toBe(200);
    expect(analystOv.body.overview.analystMetrics).toBeDefined();
    expect(analystOv.body.overview.financeMetrics).toBeUndefined();

    const financeOv = await finance.agent.get("/api/v1/operations/overview");
    expect(financeOv.status).toBe(200);
    expect(financeOv.body.overview.financeMetrics).toBeDefined();

    const platformOv = await platform.agent.get("/api/v1/operations/overview");
    expect(platformOv.status).toBe(200);
    expect(platformOv.body.overview.platformMetrics).toBeDefined();
    expect(platformOv.body.overview.recentActivity).toBeUndefined();

    // 2. Customer directory: support balances masked; platform_admin denied
    const supportCustomers = await support.agent.get("/api/v1/operations/customers");
    expect(supportCustomers.status).toBe(200);
    expect(supportCustomers.body.customers[0].balancePaise).toBeNull();
    expect((await finance.agent.get("/api/v1/operations/customers")).body.customers[0].balancePaise).not.toBeNull();
    expect((await platform.agent.get("/api/v1/operations/customers")).status).toBe(403);

    // 3. Transaction lookup/monitoring: support, analyst, finance allowed; platform_admin & customer denied
    expect((await support.agent.get("/api/v1/operations/transactions")).status).toBe(200);
    expect((await analyst.agent.get("/api/v1/operations/transactions")).status).toBe(200);
    expect((await finance.agent.get("/api/v1/operations/transactions")).status).toBe(200);
    expect((await platform.agent.get("/api/v1/operations/transactions")).status).toBe(403);
    expect((await customer.agent.get("/api/v1/operations/transactions")).status).toBe(403);

    // 4. Disputes: only support_agent can PATCH; analyst/finance can read but NOT mutate; platform_admin cannot access
    expect((await analyst.agent.get("/api/v1/operations/disputes")).status).toBe(200);
    expect((await finance.agent.get("/api/v1/operations/disputes")).status).toBe(200);
    expect((await platform.agent.get("/api/v1/operations/disputes")).status).toBe(403);

    for (const actor of [customer, analyst, finance, platform]) {
      const attempt = await actor.agent
        .patch(`/api/v1/operations/disputes/${disputeId}`)
        .set("x-csrf-token", actor.csrfToken)
        .send({ status: "in_review", resolutionNote: "Unauthorized update" });
      expect(attempt.status).toBe(403);
    }

    const supportUpdate = await support.agent
      .patch(`/api/v1/operations/disputes/${disputeId}`)
      .set("x-csrf-token", support.csrfToken)
      .send({ status: "in_review", resolutionNote: "Support agent investigating dispute." });
    expect(supportUpdate.status).toBe(200);
    expect((await support.agent.get("/api/v1/operations/dispute-activity")).status).toBe(200);

    // 5. Risk Alerts: analyst & finance allowed; customer, support, platform_admin receive 403
    expect((await analyst.agent.get("/api/v1/operations/risk-alerts")).status).toBe(200);
    expect((await finance.agent.get("/api/v1/operations/risk-alerts")).status).toBe(200);
    expect((await customer.agent.get("/api/v1/operations/risk-alerts")).status).toBe(403);
    expect((await support.agent.get("/api/v1/operations/risk-alerts")).status).toBe(403);
    expect((await platform.agent.get("/api/v1/operations/risk-alerts")).status).toBe(403);

    // 6. Reports & Reconciliation: analyst & finance allowed; customer, support, platform_admin receive 403
    const reportsRes = await analyst.agent.get("/api/v1/operations/reports");
    expect(reportsRes.status).toBe(200);
    expect(reportsRes.body.report.ledgerSummary.isBalanced).toBe(true);
    expect(reportsRes.body.report.fundingBreakdown).toBeDefined();
    expect(reportsRes.body.report.velocityMetrics).toBeDefined();

    expect((await finance.agent.get("/api/v1/operations/reports")).status).toBe(200);
    expect((await support.agent.get("/api/v1/operations/reports")).status).toBe(403);
    expect((await platform.agent.get("/api/v1/operations/reports")).status).toBe(403);

    expect((await analyst.agent.get("/api/v1/reconciliation")).status).toBe(200);
    expect((await support.agent.get("/api/v1/reconciliation")).status).toBe(403);
    expect((await platform.agent.get("/api/v1/reconciliation")).status).toBe(403);

    // 7. Reversals & Refunds: ONLY finance_admin can execute; analyst, support, platform_admin, customer receive 403
    for (const actor of [customer, support, analyst, platform]) {
      const revAttempt = await actor.agent
        .post(`/api/v1/transactions/${txId}/reverse`)
        .set("x-csrf-token", actor.csrfToken)
        .send({ reason: "Unauthorized reversal test", idempotencyKey: `rbac-rev-${actor.user.role}` });
      expect(revAttempt.status).toBe(403);

      const refAttempt = await actor.agent
        .post("/api/v1/refunds")
        .set("x-csrf-token", actor.csrfToken)
        .send({
          originalTransactionId: txId,
          amountPaise: "100",
          reason: "Unauthorized refund test",
          idempotencyKey: `rbac-ref-${actor.user.role}`,
        });
      expect(refAttempt.status).toBe(403);
    }

    // Finance admin succeeds with reversal
    const finRev = await finance.agent
      .post(`/api/v1/transactions/${txId}/reverse`)
      .set("x-csrf-token", finance.csrfToken)
      .send({ reason: "Authorized finance_admin reversal", idempotencyKey: "rbac-fin-rev-ok" });
    expect(finRev.status).toBe(201);

    // 8. Settlements: analyst read-only, finance_admin can create/transition, support & platform_admin denied
    expect((await analyst.agent.get("/api/v1/settlements")).status).toBe(200);
    expect((await support.agent.get("/api/v1/settlements")).status).toBe(403);
    expect((await platform.agent.get("/api/v1/settlements")).status).toBe(403);
    const analystSettle = await analyst.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", analyst.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "rbac-settle-analyst" });
    expect(analystSettle.status).toBe(403);

    // Finance admin creates settlement, checks duplicate idempotency replay, and transitions to failed with failureReason
    const settleCreate = await finance.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", finance.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "rbac-settle-fin-1" });
    expect(settleCreate.status).toBe(201);
    const settlementId = settleCreate.body.settlement.id as string;

    const settleReplay = await finance.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", finance.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "rbac-settle-fin-1" });
    expect(settleReplay.status).toBe(200);
    expect(settleReplay.body.idempotentReplay).toBe(true);

    const settleProc = await finance.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", finance.csrfToken)
      .send({ status: "processing" });
    expect(settleProc.status).toBe(200);

    const analystTransition = await analyst.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", analyst.csrfToken)
      .send({ status: "settled" });
    expect(analystTransition.status).toBe(403);

    const settleFail = await finance.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", finance.csrfToken)
      .send({ status: "failed", failureReason: "Simulated bank rail timeout" });
    expect(settleFail.status).toBe(200);
    expect(settleFail.body.settlement.status).toBe("failed");
    expect(settleFail.body.settlement.failureReason).toBe("Simulated bank rail timeout");

    // 9. Holds: finance_admin only for staff holds/capture/expire; GET /holds includes destinationWalletCode; insufficient available balance rejected
    const aaravWallet = (await customer.agent.get("/api/v1/wallets/me")).body.wallet.id as string;
    const analystHold = await analyst.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", analyst.csrfToken)
      .send({ walletId: aaravWallet, amountPaise: "500", idempotencyKey: "rbac-hold-analyst" });
    expect(analystHold.status).toBe(403);
    const platformHold = await platform.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", platform.csrfToken)
      .send({ walletId: aaravWallet, amountPaise: "500", idempotencyKey: "rbac-hold-platform" });
    expect(platformHold.status).toBe(403);

    const excessiveHold = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({ walletId: aaravWallet, amountPaise: "999999999", idempotencyKey: "rbac-hold-excessive" });
    expect(excessiveHold.status).toBe(400);

    const holdCreated = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({
        walletId: aaravWallet,
        destinationWalletCode: "FCW-100002",
        amountPaise: "1500",
        reason: "RBAC verification escrow",
        idempotencyKey: "rbac-hold-fin-1",
      });
    expect(holdCreated.status).toBe(201);
    const createdHoldId = holdCreated.body.hold.id as string;

    const holdReplay = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({
        walletId: aaravWallet,
        destinationWalletCode: "FCW-100002",
        amountPaise: "1500",
        reason: "RBAC verification escrow",
        idempotencyKey: "rbac-hold-fin-1",
      });
    expect(holdReplay.status).toBe(200);
    expect(holdReplay.body.idempotentReplay).toBe(true);

    const listedHolds = await finance.agent.get("/api/v1/holds?limit=10");
    expect(listedHolds.status).toBe(200);
    const listedTarget = (listedHolds.body.holds as Array<{ id: string; destinationWalletCode: string | null }>).find(
      (h) => h.id === createdHoldId
    );
    expect(listedTarget?.destinationWalletCode).toBe("FCW-100002");

    expect(
      (
        await analyst.agent
          .post(`/api/v1/holds/${createdHoldId}/capture`)
          .set("x-csrf-token", analyst.csrfToken)
          .send({})
      ).status
    ).toBe(403);

    const holdCaptured = await finance.agent
      .post(`/api/v1/holds/${createdHoldId}/capture`)
      .set("x-csrf-token", finance.csrfToken)
      .send({});
    expect(holdCaptured.status).toBe(200);
    expect(holdCaptured.body.hold.status).toBe("captured");

    // 10. Admin endpoints & Audit separation & Reconciliation schema check
    expect((await finance.agent.get("/api/v1/admin/audit-logs")).status).toBe(403);
    expect((await analyst.agent.get("/api/v1/admin/audit-logs")).status).toBe(403);
    expect((await platform.agent.get("/api/v1/admin/audit-logs")).status).toBe(200);
    expect((await platform.agent.get("/api/v1/operations/audit-logs")).status).toBe(403);

    const reconRes = await finance.agent.get("/api/v1/reconciliation");
    expect(reconRes.status).toBe(200);
    expect(reconRes.body.isBalanced).toBe(true);
    expect(reconRes.body.accountCount).toBeGreaterThanOrEqual(3);
    expect(reconRes.body.mismatchCount).toBe(0);
    expect(Array.isArray(reconRes.body.accounts)).toBe(true);

    // Verify ledger remains strictly balanced after reversal, hold capture & failed settlement
    const recon = await reconcileLedgerAccounts();
    expect(recon.isBalanced).toBe(true);
  });

  it("protects the last active platform_admin and revokes sessions immediately on role change", async () => {
    const platform = await loginAs(app, "platform.admin@fincore.demo");
    const support = await loginAs(app, "support.agent@fincore.demo");

    // Attempting to deactivate the sole active platform_admin fails cleanly
    const deactivateSelf = await platform.agent
      .patch(`/api/v1/admin/users/${platform.user.userId}/status`)
      .set("x-csrf-token", platform.csrfToken)
      .send({ isActive: false });
    expect(deactivateSelf.status).toBe(400);
    expect(["SELF_DEACTIVATION", "LAST_ADMIN_PROTECTED"]).toContain(
      deactivateSelf.body.error.code
    );

    // Promote support -> ops analyst: support's existing session is immediately revoked
    const roleChange = await platform.agent
      .patch(`/api/v1/admin/users/${support.user.userId}/role`)
      .set("x-csrf-token", platform.csrfToken)
      .send({ role: "operations_analyst" });
    expect(roleChange.status).toBe(200);

    // Next refresh attempt by modified user must fail with 401
    const refreshAfterRoleChange = await support.agent
      .post("/api/v1/auth/refresh")
      .set("x-csrf-token", support.csrfToken);
    expect(refreshAfterRoleChange.status).toBe(401);
  });

  it("verifies INR 1,000/300/700 held-balance visibility, transfer blocking, administrative hold 403, multiple holds, and ledger reconciliation", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const finance = await loginAs(app, "finance.admin@fincore.demo");

    // Register a clean synthetic customer with exact INR 1,000.00 (100000 paise) funded from Aarav
    const newCustEmail = `hold.verify.${Date.now()}@fincore.demo`;
    const regAgent = request.agent(app);
    const regRes = await regAgent.post("/api/v1/auth/register").send({
      fullName: "Neha HoldTest",
      email: newCustEmail,
      password: TEST_DEMO_PASSWORD,
      phone: "+91-9000000099",
    });
    expect(regRes.status).toBe(201);
    const custWallet = await regAgent.get("/api/v1/wallets/me");
    const custWalletId = custWallet.body.wallet.id as string;
    const custWalletCode = custWallet.body.wallet.walletCode as string;
    const custCsrf = regRes.body.csrfToken as string;

    const fundRes = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        recipientWalletCode: custWalletCode,
        amountPaise: "100000",
        description: "Fund INR 1,000.00 for hold test",
        idempotencyKey: `fund-1k-${Date.now()}`,
      });
    expect(fundRes.status).toBe(201);

    // Add Priya as beneficiary for Neha
    const benRes = await regAgent
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", custCsrf)
      .send({ walletCode: "FCW-100002", nickname: "Priya" });
    expect(benRes.status).toBe(201);

    // 1. Finance Admin places an INR 300.00 (30000 paise) administrative hold
    const holdRes = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({
        walletId: custWalletId,
        amountPaise: "30000",
        reason: "Administrative compliance review",
        idempotencyKey: `admin-hold-300-${Date.now()}`,
      });
    expect(holdRes.status).toBe(201);
    const adminHoldId = holdRes.body.hold.id as string;

    // Customer sees Total=100000, Held=30000, Available=70000 + read-only hold list
    const wAfterHold = await regAgent.get("/api/v1/wallets/me");
    expect(wAfterHold.body.wallet.balancePaise).toBe("100000");
    expect(wAfterHold.body.wallet.heldBalancePaise).toBe("30000");
    expect(wAfterHold.body.wallet.availableBalancePaise).toBe("70000");

    const custHolds = await regAgent.get("/api/v1/holds");
    expect(custHolds.status).toBe(200);
    expect(custHolds.body.holds).toHaveLength(1);
    expect(custHolds.body.holds[0].holdReference).toBe(holdRes.body.hold.holdReference);

    // 2. Customer CANNOT release administrative hold (403 FORBIDDEN)
    const custReleaseAttempt = await regAgent
      .post(`/api/v1/holds/${adminHoldId}/release`)
      .set("x-csrf-token", custCsrf)
      .send({ reason: "Unauthorized self-release" });
    expect(custReleaseAttempt.status).toBe(403);

    // 3. Attempting to transfer INR 1,000.00 is rejected with informative held-balance message
    const blockedXfer = await regAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", custCsrf)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "100000",
        idempotencyKey: `blocked-1k-${Date.now()}`,
      });
    expect(blockedXfer.status).toBe(400);
    expect(blockedXfer.body.error.code).toBe("INSUFFICIENT_FUNDS");
    expect(blockedXfer.body.error.message).toContain("1,000.00");
    expect(blockedXfer.body.error.message).toContain("300.00");
    expect(blockedXfer.body.error.message).toContain("700.00");
    expect(blockedXfer.body.error.details.availableBalancePaise).toBe("70000");

    // 4. Transferring exact available INR 700.00 (70000 paise) succeeds
    const validXfer = await regAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", custCsrf)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "70000",
        idempotencyKey: `valid-700-${Date.now()}`,
      });
    expect(validXfer.status).toBe(201);

    const wAfterSpend = await regAgent.get("/api/v1/wallets/me");
    expect(wAfterSpend.body.wallet.balancePaise).toBe("30000");
    expect(wAfterSpend.body.wallet.heldBalancePaise).toBe("30000");
    expect(wAfterSpend.body.wallet.availableBalancePaise).toBe("0");

    // 5. Finance Admin releases INR 300.00 hold -> Total=30000, Held=0, Available=30000
    const finRelease = await finance.agent
      .post(`/api/v1/holds/${adminHoldId}/release`)
      .set("x-csrf-token", finance.csrfToken)
      .send({ reason: "Verification cleared" });
    expect(finRelease.status).toBe(200);

    const wAfterRelease = await regAgent.get("/api/v1/wallets/me");
    expect(wAfterRelease.body.wallet.balancePaise).toBe("30000");
    expect(wAfterRelease.body.wallet.heldBalancePaise).toBe("0");
    expect(wAfterRelease.body.wallet.availableBalancePaise).toBe("30000");

    // 6. Multiple simultaneous holds + expiration restore
    const holdA = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({ walletId: custWalletId, amountPaise: "10000", idempotencyKey: `multi-a-${Date.now()}` });
    const holdB = await finance.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", finance.csrfToken)
      .send({ walletId: custWalletId, amountPaise: "15000", idempotencyKey: `multi-b-${Date.now()}` });
    expect(holdA.status).toBe(201);
    expect(holdB.status).toBe(201);

    const wMulti = await regAgent.get("/api/v1/wallets/me");
    expect(wMulti.body.wallet.heldBalancePaise).toBe("25000");
    expect(wMulti.body.wallet.availableBalancePaise).toBe("5000");

    const expA = await finance.agent
      .post(`/api/v1/holds/${holdA.body.hold.id}/expire`)
      .set("x-csrf-token", finance.csrfToken)
      .send({ reason: "Expired hold test" });
    expect(expA.status).toBe(200);
    expect((await regAgent.get("/api/v1/wallets/me")).body.wallet.availableBalancePaise).toBe("15000");

    // Global double-entry invariant strictly balanced
    const recon = await reconcileLedgerAccounts();
    expect(recon.isBalanced).toBe(true);
  });
});
