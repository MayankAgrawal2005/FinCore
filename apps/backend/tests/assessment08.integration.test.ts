import crypto from "node:crypto";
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
import { processNotificationDelivery } from "../src/modules/notifications/notifications.service.js";
import { reconcileLedgerAccounts } from "../src/modules/reconciliation/reconciliation.service.js";
import { expireOverdueHolds } from "../src/workers/worker.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";
const TEST_WEBHOOK_SECRET = "whsec_test_fincore_sandbox_verification_secret_123";

function signStripeTestPayload(payloadStr: string, secret: string): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payloadStr}`, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${sig}`;
}

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({
    email,
    password: TEST_DEMO_PASSWORD,
  });
  expect(res.status).toBe(200);
  return { agent, csrfToken: res.body.csrfToken as string, user: res.body.user as { userId: string } };
}

describe("Assessments 06, 07, 08 & 12 Consistency, Risk, Webhooks & Workers integration tests", () => {
  const app = createApp();
  const previousWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    await runMigrations({ direction: "up", useTestDb: true });

    const connStr = resolveDatabaseConnectionString(true);
    if (!connStr || !["localhost", "127.0.0.1"].includes(new URL(connStr).hostname)) {
      throw new Error("Refusing destructive setup outside localhost");
    }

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
  });

  afterAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = previousWebhookSecret;
    await closeDatabasePool();
  });

  it("verifies raw-body HMAC webhooks, rejects invalid signatures, deduplicates events, and posts atomic balanced credits", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");

    const beforeBalance = BigInt(
      (await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );

    const piRes = await aarav.agent
      .post("/api/v1/payment-intents")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "150000",
        currency: "INR",
        idempotencyKey: "a08-topup-pi-1",
      });
    expect(piRes.status).toBe(201);
    const intentId = piRes.body.paymentIntent.id as string;

    const eventPayload = JSON.stringify({
      id: "evt_test_topup_0001",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_stripe_test_0001",
          amount: 150000,
          currency: "inr",
          metadata: { fincore_payment_intent_id: intentId },
        },
      },
    });

    // 1. Missing or invalid signature is rejected with 400 INVALID_WEBHOOK_SIGNATURE
    const invalidSigRes = await request(app)
      .post("/api/v1/webhooks/stripe")
      .set("Content-Type", "application/json")
      .set("stripe-signature", "t=12345,v1=deadbeef")
      .send(eventPayload);
    expect(invalidSigRes.status).toBe(400);
    expect(invalidSigRes.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");

    // Balance unchanged
    expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(
      beforeBalance
    );

    // 2. Valid signature settles payment intent atomically via balanced double-entry posting
    const validSig = signStripeTestPayload(eventPayload, TEST_WEBHOOK_SECRET);
    const webhookRes = await request(app)
      .post("/api/v1/webhooks/stripe")
      .set("Content-Type", "application/json")
      .set("stripe-signature", validSig)
      .send(eventPayload);
    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.financialEffectApplied).toBe(true);
    expect(webhookRes.body.duplicate).toBe(false);

    const afterBalance = BigInt(
      (await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise
    );
    expect(afterBalance - beforeBalance).toBe(150000n);

    // 3. Duplicate webhook delivery applies zero double-credit
    const dupWebhookRes = await request(app)
      .post("/api/v1/webhooks/stripe")
      .set("Content-Type", "application/json")
      .set("stripe-signature", validSig)
      .send(eventPayload);
    expect(dupWebhookRes.status).toBe(200);
    expect(dupWebhookRes.body.duplicate).toBe(true);
    expect(dupWebhookRes.body.financialEffectApplied).toBe(false);

    expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(
      afterBalance
    );

    // 4. Provider reconciliation confirms webhook + intent alignment
    const piRecon = await analyst.agent.get("/api/v1/payment-intents/reconcile");
    expect(piRecon.status).toBe(200);
    const settledItem = piRecon.body.items.find(
      (i: { paymentIntentId: string }) => i.paymentIntentId === intentId
    );
    expect(settledItem.status).toBe("succeeded");
    expect(settledItem.reconciled).toBe(true);

    // 5. Notification delivery without live Mailtrap credentials records sandbox_skipped honestly
    const notifResult = await processNotificationDelivery({
      channel: "email",
      recipient: "aarav.customer@fincore.demo",
      eventType: "SANDBOX_TOPUP_SUCCEEDED",
      idempotencyKey: "notif-test-1",
      message: "Top-up settled",
    });
    expect(notifResult.status).toBe("sandbox_skipped");
  });

  it("handles 8 concurrent transfers safely under account locking and expires overdue holds", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");

    // Register fresh customer with exact ₹500.00 (50000 paise)
    const sender = request.agent(app);
    const reg = await sender.post("/api/v1/auth/register").send({
      email: "concurrent.sender@fincore.demo",
      password: TEST_DEMO_PASSWORD,
      fullName: "Concurrent Sender",
    });
    expect(reg.status).toBe(201);
    const senderCsrf = reg.body.csrfToken as string;
    const senderWalletCode = reg.body.wallet.walletCode as string;

    const fund = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        recipientWalletCode: senderWalletCode,
        amountPaise: "50000",
        description: "Fund concurrency wallet",
        idempotencyKey: "a07-fund-sender",
      });
    expect(fund.status).toBe(201);

    // Fire 8 concurrent ₹100.00 (10000 paise) transfers against ₹500.00 -> exactly 5 must succeed, 3 must fail 400
    const burst = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        sender
          .post("/api/v1/transfers")
          .set("x-csrf-token", senderCsrf)
          .send({
            recipientWalletCode: "FCW-100002",
            amountPaise: "10000",
            description: `Burst transfer #${idx + 1}`,
            idempotencyKey: `a07-burst-${idx}`,
          })
      )
    );

    const succeeded = burst.filter((r) => r.status === 201).length;
    const rejected = burst.filter((r) => r.status === 400).length;
    expect(succeeded).toBe(5);
    expect(rejected).toBe(3);

    const senderWallet = await sender.get("/api/v1/wallets/me");
    expect(senderWallet.body.wallet.balancePaise).toBe("0");

    // Test overdue hold auto-expiration sweep
    const pool = getDatabasePool()!;
    const holdRes = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "5000",
        reason: "Scheduled expiry test",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        idempotencyKey: "a08-hold-auto-expire",
      });
    expect(holdRes.status).toBe(201);
    const holdId = holdRes.body.hold.id as string;

    // Backdate expires_at strictly inside test DB to simulate elapsed deadline
    await pool.query(`UPDATE fincore.holds SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [
      holdId,
    ]);
    const expiredCount = await expireOverdueHolds();
    expect(expiredCount).toBeGreaterThanOrEqual(1);

    const checkHold = await aarav.agent.get(`/api/v1/holds/${holdId}`);
    expect(checkHold.body.hold.status).toBe("expired");
  });

  it("evaluates high-value transfer risk alerts with decision-support disclaimer and reconciles entire ledger", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");

    // High-value simulated transfer >= INR 10,000 (1,000,000 paise) triggers non-blocking risk alert
    const largeXfer = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "1200000",
        description: "High value risk trigger test",
        idempotencyKey: "a06-large-xfer-1",
      });
    expect(largeXfer.status).toBe(201);

    const alertsRes = await analyst.agent.get("/api/v1/operations/risk-alerts");
    expect(alertsRes.status).toBe(200);
    expect(alertsRes.body.decisionSupportDisclaimer).toContain("decision-support");
    expect(alertsRes.body.riskAlerts.length).toBeGreaterThanOrEqual(1);

    const alertId = alertsRes.body.riskAlerts[0].id as string;
    const triageRes = await analyst.agent
      .patch(`/api/v1/operations/risk-alerts/${alertId}`)
      .set("x-csrf-token", analyst.csrfToken)
      .send({ status: "investigating", resolutionNote: "Reviewed synthetic alert" });
    expect(triageRes.status).toBe(200);
    expect(triageRes.body.riskAlert.status).toBe("investigating");

    // Final ledger reconciliation invariant across all operations
    const recon = await reconcileLedgerAccounts();
    expect(recon.isBalanced).toBe(true);
    expect(recon.globalLedgerMatches).toBe(true);
    expect(recon.mismatchCount).toBe(0);
    expect(recon.totalDebitsPaise).toBe(recon.totalCreditsPaise);
  });
});
