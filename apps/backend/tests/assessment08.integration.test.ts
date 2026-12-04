import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import { expireOverdueHolds, recoverPendingNotifications } from "../src/workers/worker.js";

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

  it("supports Razorpay test-mode orders, checkout & raw-body webhook verification, duplicate protection, failed payment handling, and Mailtrap/Twilio safety", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const origFetch = globalThis.fetch;
    const prevEnv = {
      PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
      RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
      MAILTRAP_API_TOKEN: process.env.MAILTRAP_API_TOKEN,
      MAILTRAP_INBOX_ID: process.env.MAILTRAP_INBOX_ID,
      TWILIO_TEST_RECIPIENT: process.env.TWILIO_TEST_RECIPIENT,
    };

    try {
      const rzpKeySecret = "rzp_test_secret_ci_mock_123456";
      const rzpWebhookSecret = "rzp_whsec_ci_mock_123456";
      process.env.PAYMENT_PROVIDER = "razorpay";
      process.env.RAZORPAY_KEY_ID = "rzp_test_ci_mock_001";
      process.env.RAZORPAY_KEY_SECRET = rzpKeySecret;
      delete process.env.RAZORPAY_WEBHOOK_SECRET;

      // Reject live Razorpay key prefix immediately
      process.env.RAZORPAY_KEY_ID = "rzp_live_forbidden_key";
      const liveBlocked = await aarav.agent
        .post("/api/v1/payment-intents")
        .set("x-csrf-token", aarav.csrfToken)
        .send({ amountPaise: "50000", currency: "INR", idempotencyKey: "a08-rzp-live-reject" });
      expect(liveBlocked.status).toBe(500);
      expect(liveBlocked.body.error.code).toBe("LIVE_PAYMENT_KEY_FORBIDDEN");
      process.env.RAZORPAY_KEY_ID = "rzp_test_ci_mock_001";

      // Unsigned/unconfigured webhook secret rejects cleanly with 503
      const unconfiguredWh = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_x" } } } }));
      expect(unconfiguredWh.status).toBe(503);
      expect(unconfiguredWh.body.error.code).toBe("WEBHOOK_SECRET_NOT_CONFIGURED");

      // Mock Razorpay Test API + Mailtrap Sandbox HTTP calls cleanly for isolated CI runs
      let capturedMockStatus = "captured";
      let currentOrderId = "";
      vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://api.razorpay.com/v1/orders" && init?.method === "POST") {
          const parsed = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              id: `order_mock_${parsed.receipt}`,
              amount: parsed.amount,
              currency: "INR",
              status: "created",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.startsWith("https://api.razorpay.com/v1/payments/")) {
          const payId = decodeURIComponent(url.split("/").pop() ?? "");
          return new Response(
            JSON.stringify({
              id: payId,
              order_id: payId === "pay_mock_mismatch" ? "order_wrong" : currentOrderId,
              amount: 75000,
              currency: "INR",
              status: capturedMockStatus,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.startsWith("https://sandbox.api.mailtrap.io/api/send/")) {
          return new Response(JSON.stringify({ success: true, message_ids: ["mt-mock-id-1"] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return origFetch(input as RequestInfo, init);
      });

      const startBalance = BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise);

      // 1. Server-side Razorpay order creation
      const createPi = await aarav.agent
        .post("/api/v1/payment-intents")
        .set("x-csrf-token", aarav.csrfToken)
        .send({ amountPaise: "75000", currency: "INR", idempotencyKey: "a08-rzp-pi-1" });
      expect(createPi.status).toBe(201);
      expect(createPi.body.providerIntegrationPending).toBe(false);
      expect(createPi.body.razorpayOrder.orderId).toMatch(/^order_mock_/);
      const intentId = createPi.body.paymentIntent.id as string;
      currentOrderId = createPi.body.razorpayOrder.orderId as string;

      // 2. Reject invalid checkout signature without crediting wallet
      const badCheckout = await aarav.agent
        .post(`/api/v1/payment-intents/${intentId}/razorpay/verify`)
        .set("x-csrf-token", aarav.csrfToken)
        .send({
          razorpay_order_id: currentOrderId,
          razorpay_payment_id: "pay_mock_001",
          razorpay_signature: "0".repeat(64),
        });
      expect(badCheckout.status).toBe(400);
      expect(badCheckout.body.error.code).toBe("INVALID_PAYMENT_SIGNATURE");
      expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(startBalance);

      // 3. Reject non-captured payment status from Razorpay API check without crediting wallet
      const validCheckoutSig = crypto
        .createHmac("sha256", rzpKeySecret)
        .update(`${currentOrderId}|pay_mock_001`)
        .digest("hex");
      capturedMockStatus = "authorized";
      const notCapturedRes = await aarav.agent
        .post(`/api/v1/payment-intents/${intentId}/razorpay/verify`)
        .set("x-csrf-token", aarav.csrfToken)
        .send({
          razorpay_order_id: currentOrderId,
          razorpay_payment_id: "pay_mock_001",
          razorpay_signature: validCheckoutSig,
        });
      expect(notCapturedRes.status).toBe(409);
      expect(notCapturedRes.body.error.code).toBe("PAYMENT_NOT_CAPTURED");
      expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(startBalance);
      capturedMockStatus = "captured";

      // 4. Valid signature + captured status settles atomically & increments balance
      const verifyOk = await aarav.agent
        .post(`/api/v1/payment-intents/${intentId}/razorpay/verify`)
        .set("x-csrf-token", aarav.csrfToken)
        .send({
          razorpay_order_id: currentOrderId,
          razorpay_payment_id: "pay_mock_001",
          razorpay_signature: validCheckoutSig,
        });
      expect(verifyOk.status).toBe(200);
      expect(verifyOk.body.settled).toBe(true);
      expect(verifyOk.body.financialEffectApplied).toBe(true);
      expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(
        startBalance + 75000n
      );

      // 4. Duplicate checkout verify retry + Razorpay webhook delivery NEVER double-credit
      const replayVerify = await aarav.agent
        .post(`/api/v1/payment-intents/${intentId}/razorpay/verify`)
        .set("x-csrf-token", aarav.csrfToken)
        .send({
          razorpay_order_id: currentOrderId,
          razorpay_payment_id: "pay_mock_001",
          razorpay_signature: validCheckoutSig,
        });
      expect(replayVerify.status).toBe(200);
      expect(replayVerify.body.alreadySettled).toBe(true);
      expect(replayVerify.body.financialEffectApplied).toBe(false);

      process.env.RAZORPAY_WEBHOOK_SECRET = rzpWebhookSecret;
      const rzpWhPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_mock_001",
              order_id: currentOrderId,
              amount: 75000,
              currency: "INR",
              status: "captured",
              notes: { fincore_payment_intent_id: intentId },
            },
          },
        },
      });
      const rzpWhSig = crypto.createHmac("sha256", rzpWebhookSecret).update(rzpWhPayload).digest("hex");

      const invalidRzpWh = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", "0".repeat(64))
        .send(rzpWhPayload);
      expect(invalidRzpWh.status).toBe(400);

      const whDupRes = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", rzpWhSig)
        .send(rzpWhPayload);
      expect(whDupRes.status).toBe(200);
      expect(whDupRes.body.financialEffectApplied).toBe(false);
      expect(BigInt((await aarav.agent.get("/api/v1/wallets/me")).body.wallet.balancePaise)).toBe(
        startBalance + 75000n
      );

      // 5. Failed payment handling marks intent 'failed' cleanly
      const failPi = await aarav.agent
        .post("/api/v1/payment-intents")
        .set("x-csrf-token", aarav.csrfToken)
        .send({ amountPaise: "25000", currency: "INR", idempotencyKey: "a08-rzp-pi-fail" });
      expect(failPi.status).toBe(201);
      const failRes = await aarav.agent
        .post(`/api/v1/payment-intents/${failPi.body.paymentIntent.id}/fail`)
        .set("x-csrf-token", aarav.csrfToken)
        .send({ reason: "Customer cancelled test checkout" });
      expect(failRes.status).toBe(200);
      expect(failRes.body.paymentIntent.status).toBe("failed");

      // 6. Mailtrap mocked send succeeds & Twilio without TWILIO_TEST_RECIPIENT skips safely
      process.env.MAILTRAP_API_TOKEN = "mock-mailtrap-token";
      process.env.MAILTRAP_INBOX_ID = "999999";
      delete process.env.TWILIO_TEST_RECIPIENT;
      const emailRes = await processNotificationDelivery({
        channel: "email",
        recipient: "aarav.customer@fincore.demo",
        eventType: "SANDBOX_TOPUP_SUCCEEDED",
        idempotencyKey: "notif-rzp-test-email",
        message: "Mocked Mailtrap check",
      });
      expect(emailRes.status).toBe("sent");

      const smsRes = await processNotificationDelivery({
        channel: "sms",
        recipient: "+919000000001",
        eventType: "SANDBOX_TOPUP_SUCCEEDED",
        idempotencyKey: "notif-rzp-test-sms",
        message: "Mocked Twilio guard check",
      });
      expect(smsRes.status).toBe("sandbox_skipped");

      // 7. PostgreSQL notification recovery sweep processes stale queued jobs idempotently after Redis restart/sleep
      const pool = getDatabasePool()!;
      const staleInsert = await pool.query<{ id: string }>(
        `INSERT INTO fincore.notification_jobs (
           channel, recipient, event_type, idempotency_key, status, payload, updated_at
         )
         VALUES (
           'email',
           'aarav.customer@fincore.demo',
           'RECOVERY_NOTICE',
           'notif-pg-recovery-test-1',
           'queued',
           $1::jsonb,
           NOW() - INTERVAL '2 minutes'
         )
         RETURNING id`,
        [JSON.stringify({ subject: "Recovery Notice", message: "Recovered from PG" })]
      );
      const recoveredCount = await recoverPendingNotifications();
      expect(recoveredCount).toBeGreaterThanOrEqual(1);
      const recoveredRow = await pool.query<{ status: string }>(
        `SELECT status FROM fincore.notification_jobs WHERE id = $1`,
        [staleInsert.rows[0].id]
      );
      expect(recoveredRow.rows[0]?.status).toBe("sent");
      const replayRecovery = await recoverPendingNotifications();
      expect(replayRecovery).toBe(0);

      const reconAfter = await reconcileLedgerAccounts();
      expect(reconAfter.isBalanced).toBe(true);
      expect(reconAfter.mismatchCount).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
