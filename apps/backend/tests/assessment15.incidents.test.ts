import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import {
  closeDatabasePool,
  getDatabasePool,
  withTransaction,
} from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";
import { reconcileLedgerAccounts } from "../src/modules/reconciliation/reconciliation.service.js";
import { evaluateAndPersistRiskAlert } from "../src/modules/risk/risk.service.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";
const TEST_WEBHOOK_SECRET = "whsec_incident_simulation_secret_123";

function signPayload(payload: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const mac = crypto.createHmac("sha256", secret).update(`${ts}.${payload}`, "utf8").digest("hex");
  return `t=${ts},v1=${mac}`;
}

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({ email, password: TEST_DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return { agent, csrfToken: res.body.csrfToken as string, user: res.body.user as { userId: string } };
}

describe("Assessment 15 Financial Incident Simulations & Proof of Recovery", () => {
  const app = createApp();

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    await runMigrations({ direction: "up", useTestDb: true });
    const pool = getDatabasePool()!;
    await pool.query(`
      TRUNCATE TABLE
        fincore.notification_jobs, fincore.webhook_events, fincore.risk_alerts,
        fincore.mfa_challenges, fincore.refresh_sessions, fincore.audit_logs,
        fincore.disputes, fincore.settlements, fincore.holds, fincore.reversals,
        fincore.refunds, fincore.payment_intents, fincore.ledger_entries,
        fincore.transactions, fincore.beneficiaries, fincore.wallets,
        fincore.customer_profiles, fincore.accounts, fincore.users
      RESTART IDENTITY CASCADE
    `);
    await runSeed({ useTestDb: true, password: TEST_DEMO_PASSWORD });
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it("simulates all 5 controlled financial incidents and proves ledger integrity and recovery", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");

    // Incident 1: Duplicate payment webhook delivery (3 deliveries of identical signed event)
    const piRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ amountPaise: "50000", currency: "INR", idempotencyKey: "inc-01-pi" });
    expect(piRes.status).toBe(201);
    const intentId = piRes.body.paymentIntent.id as string;

    const beforeBal = BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise);
    const payload = JSON.stringify({
      id: "evt_inc_01_dup",
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_inc_01", amount: 50000, metadata: { fincore_payment_intent_id: intentId } } },
    });
    const sig = signPayload(payload, TEST_WEBHOOK_SECRET);

    const deliveries = await Promise.all([
      request(app).post("/api/v1/webhooks/stripe").set("Content-Type", "application/json").set("stripe-signature", sig).send(payload),
      request(app).post("/api/v1/webhooks/stripe").set("Content-Type", "application/json").set("stripe-signature", sig).send(payload),
      request(app).post("/api/v1/webhooks/stripe").set("Content-Type", "application/json").set("stripe-signature", sig).send(payload),
    ]);
    const settledCount = deliveries.filter((d) => d.body.financialEffectApplied === true).length;
    expect(settledCount).toBe(1);
    expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(
      beforeBal + 50000n
    );

    // Incident 2: Mismatched / failed settlement + recovery via failed status & reversal
    const xferRes = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ recipientWalletCode: "FCW-100002", amountPaise: "40000", idempotencyKey: "inc-02-xfer" });
    const stlRes = await financeAdmin.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ transactionId: xferRes.body.transaction.id, idempotencyKey: "inc-02-stl" });
    await financeAdmin.agent
      .post(`/api/v1/settlements/${stlRes.body.settlement.id}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "processing" });
    const failedStl = await financeAdmin.agent
      .post(`/api/v1/settlements/${stlRes.body.settlement.id}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "failed", failureReason: "Simulated settlement mismatch" });
    expect(failedStl.body.settlement.status).toBe("failed");

    const revAfterFail = await financeAdmin.agent
      .post(`/api/v1/transactions/${xferRes.body.transaction.id}/reverse`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ reason: "Incident 02 recovery reversal", idempotencyKey: "inc-02-rev" });
    expect(revAfterFail.status).toBe(201);

    // Incident 3: Attempted unbalanced ledger posting blocked by DB trigger
    const pool = getDatabasePool()!;
    const acct = (await pool.query<{ id: string }>(`SELECT id FROM fincore.accounts LIMIT 1`)).rows[0].id;
    const wal = (await pool.query<{ id: string }>(`SELECT id FROM fincore.wallets LIMIT 1`)).rows[0].id;
    await expect(
      withTransaction(async (client) => {
        const tx = await client.query<{ id: string }>(
          `INSERT INTO fincore.transactions (reference, transaction_type, status, initiated_by_user_id, destination_wallet_id, amount_paise, currency)
           VALUES ('TXN-INC-UNBALANCED', 'funding', 'completed', $1, $2, 1000, 'INR') RETURNING id`,
          [aarav.user.userId, wal]
        );
        await client.query(
          `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
           VALUES ($1, $2, 'credit', 1000, 'INR')`,
          [tx.rows[0].id, acct]
        );
      })
    ).rejects.toThrow(/Unbalanced ledger posting/i);

    // Incident 4: Latency / unreachable FastAPI fallback preserves transfer commit & alert creation
    const origAnalyticsUrl = process.env.ANALYTICS_SERVICE_URL;
    process.env.ANALYTICS_SERVICE_URL = "http://127.0.0.1:59999";
    const fallbackRisk = await evaluateAndPersistRiskAlert({
      userId: aarav.user.userId,
      amountPaise: "1500000",
    });
    process.env.ANALYTICS_SERVICE_URL = origAnalyticsUrl;
    expect(fallbackRisk.alertCreated).toBe(true);

    // Incident 5: High-risk activity alert escalated cleanly without altering wallet balance
    const balBeforeAlert = (await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise;
    const escRes = await analyst.agent
      .patch(`/api/v1/operations/risk-alerts/${fallbackRisk.alertId}`)
      .set("x-csrf-token", analyst.csrfToken)
      .send({ status: "escalated", resolutionNote: "Incident 05 triage complete" });
    expect(escRes.status).toBe(200);
    expect((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise).toBe(balBeforeAlert);

    // Final proof of recovery: 100% balanced ledger with 0 account/hold mismatches
    const recon = await reconcileLedgerAccounts();
    expect(recon.isBalanced).toBe(true);
    expect(recon.mismatchCount).toBe(0);
    expect(recon.totalDebitsPaise).toBe(recon.totalCreditsPaise);
  });
});
