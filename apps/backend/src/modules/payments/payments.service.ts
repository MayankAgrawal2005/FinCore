import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";
import { enqueueNotificationJob } from "../notifications/notifications.service.js";

const WEBHOOK_TOLERANCE_SECONDS = 300;
const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

export function getRazorpayConfig(): {
  provider: string;
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
  isConfigured: boolean;
} {
  const provider =
    (env.NODE_ENV === "test" ? process.env.PAYMENT_PROVIDER : undefined) ??
    env.PAYMENT_PROVIDER ??
    process.env.PAYMENT_PROVIDER ??
    "razorpay";
  const keyId =
    (env.NODE_ENV === "test" ? process.env.RAZORPAY_KEY_ID : undefined) ??
    env.RAZORPAY_KEY_ID ??
    process.env.RAZORPAY_KEY_ID;
  const keySecret =
    (env.NODE_ENV === "test" ? process.env.RAZORPAY_KEY_SECRET : undefined) ??
    env.RAZORPAY_KEY_SECRET ??
    process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret =
    (env.NODE_ENV === "test" ? process.env.RAZORPAY_WEBHOOK_SECRET : undefined) ??
    env.RAZORPAY_WEBHOOK_SECRET ??
    process.env.RAZORPAY_WEBHOOK_SECRET;

  if (keyId && !keyId.startsWith("rzp_test_")) {
    throw new AppError(
      500,
      "LIVE_PAYMENT_KEY_FORBIDDEN",
      "Only Razorpay test-mode keys (rzp_test_) are permitted in FinCore"
    );
  }

  return {
    provider,
    keyId,
    keySecret,
    webhookSecret,
    isConfigured: provider === "razorpay" && Boolean(keyId && keySecret),
  };
}

export async function createRazorpayTestOrder(params: {
  amountPaise: string;
  receipt: string;
  paymentIntentId: string;
  walletCode: string;
}): Promise<{ id: string; amount: number; currency: string; status: string }> {
  const cfg = getRazorpayConfig();
  if (!cfg.keyId || !cfg.keySecret) {
    throw new AppError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "Razorpay test credentials are not configured");
  }

  const amountBig = BigInt(params.amountPaise);
  if (amountBig <= 0n || amountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AppError(400, "INVALID_AMOUNT", "Order amount exceeds safe integer paise limits");
  }

  const authHeader = `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64")}`;
  const response = await fetch(`${RAZORPAY_API_BASE}/orders`, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: Number(amountBig),
      currency: "INR",
      receipt: params.receipt.slice(0, 40),
      notes: {
        fincore_payment_intent_id: params.paymentIntentId,
        wallet_code: params.walletCode,
        simulated_platform: "true",
      },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new AppError(
      502,
      "RAZORPAY_ORDER_FAILED",
      `Razorpay test order creation failed (HTTP ${response.status})${errText ? `: ${errText.slice(0, 140)}` : ""}`
    );
  }

  return (await response.json()) as { id: string; amount: number; currency: string; status: string };
}

export function verifyRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (!orderId || !paymentId || !signature || !keySecret) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(signature.trim(), "utf8");
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string
): boolean {
  if (!signatureHeader || !webhookSecret) {
    return false;
  }
  const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(signatureHeader.trim(), "utf8");
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

interface LockedIntentRow {
  id: string;
  reference: string;
  customer_id: string;
  customer_email: string;
  wallet_id: string;
  account_id: string;
  amount_paise: string;
  currency: string;
  status: string;
  provider_reference?: string | null;
}

async function applyTopupCreditInTransaction(params: {
  client: import("pg").PoolClient;
  intent: LockedIntentRow;
  providerLabel: string;
  eventId: string;
  providerRef: string | null;
  webhookRowId?: string;
  requestId?: string;
}): Promise<{
  transactionReference: string;
  customerEmail: string;
  paymentIntentId: string;
  amountPaise: string;
}> {
  const { client, intent } = params;
  let fundingAccountRes = await client.query<{ id: string }>(
    `SELECT id FROM fincore.accounts WHERE code = 'SYSTEM_SANDBOX_TOPUP'`
  );
  if (!fundingAccountRes.rows[0]) {
    fundingAccountRes = await client.query<{ id: string }>(
      `INSERT INTO fincore.accounts (code, account_type, normal_balance, currency, balance_paise)
       VALUES ('SYSTEM_SANDBOX_TOPUP', 'system_funding', 'debit', 'INR', 0)
       RETURNING id`
    );
  }
  const fundingAccountId = fundingAccountRes.rows[0].id;

  const lockOrder = [fundingAccountId, intent.account_id].sort();
  await client.query(
    `SELECT id FROM fincore.accounts WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
    [lockOrder]
  );

  const txRef = `TXN-TOPUP-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const txRes = await client.query<{ id: string }>(
    `INSERT INTO fincore.transactions (
       reference, transaction_type, status, initiated_by_user_id,
       source_wallet_id, destination_wallet_id, amount_paise, currency, description
     )
     VALUES ($1, 'funding', 'completed', $2, NULL, $3, $4::bigint, 'INR', $5)
     RETURNING id`,
    [
      txRef,
      intent.customer_id,
      intent.wallet_id,
      intent.amount_paise,
      `${params.providerLabel} test-mode top-up settlement (${intent.reference} / ${params.eventId})`,
    ]
  );
  const txId = txRes.rows[0].id;

  await client.query(
    `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
     VALUES
       ($1, $2, 'debit', $4::bigint, 'INR'),
       ($1, $3, 'credit', $4::bigint, 'INR')`,
    [txId, fundingAccountId, intent.account_id, intent.amount_paise]
  );

  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
    [fundingAccountId, intent.amount_paise]
  );
  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
    [intent.account_id, intent.amount_paise]
  );

  await client.query(
    `UPDATE fincore.payment_intents
     SET status = 'succeeded', provider_reference = COALESCE(provider_reference, $2), updated_at = NOW()
     WHERE id = $1`,
    [intent.id, params.providerRef]
  );

  if (params.webhookRowId) {
    await client.query(
      `UPDATE fincore.webhook_events
       SET payment_intent_id = $2, processing_status = 'processed', processed_at = NOW()
       WHERE id = $1`,
      [params.webhookRowId, intent.id]
    );
  }

  await client.query(
    `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
     VALUES ($1, 'SANDBOX_TOPUP_SETTLED', 'payment_intent', $2, $3::jsonb, $4)`,
    [
      intent.customer_id,
      intent.id,
      JSON.stringify({
        provider: params.providerLabel,
        eventId: params.eventId,
        txReference: txRef,
        amountPaise: intent.amount_paise,
      }),
      params.requestId ?? null,
    ]
  );

  return {
    transactionReference: txRef,
    customerEmail: intent.customer_email,
    paymentIntentId: intent.id,
    amountPaise: intent.amount_paise,
  };
}

export function verifyStripeWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!signatureHeader) {
    return false;
  }

  const parts = signatureHeader.split(",").map((p) => p.trim());
  const timestampPart = parts.find((p) => p.startsWith("t="));
  const v1Parts = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));

  if (!timestampPart || v1Parts.length === 0) {
    return false;
  }

  const timestamp = Number(timestampPart.slice(2));
  if (!Number.isFinite(timestamp) || Math.abs(nowEpochSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expectedMac = crypto.createHmac("sha256", secret).update(signedPayload, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedMac, "utf8");

  return v1Parts.some((candidate) => {
    const candidateBuf = Buffer.from(candidate, "utf8");
    if (candidateBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  });
}

interface ParsedStripeEvent {
  id: string;
  type: string;
  data?: {
    object?: {
      id?: string;
      amount?: number;
      currency?: string;
      metadata?: { fincore_payment_intent_id?: string; reference?: string };
    };
  };
}

export async function processStripeWebhookEvent(params: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  webhookSecretOverride?: string;
  requestId?: string;
}): Promise<{
  received: true;
  eventId: string;
  eventType: string;
  duplicate: boolean;
  financialEffectApplied: boolean;
  transactionReference?: string;
}> {
  const secret =
    params.webhookSecretOverride ??
    (env.NODE_ENV === "test" ? process.env.STRIPE_WEBHOOK_SECRET : undefined) ??
    env.STRIPE_WEBHOOK_SECRET ??
    process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new AppError(503, "WEBHOOK_SECRET_NOT_CONFIGURED", "Stripe sandbox webhook secret is not configured");
  }

  const validSig = verifyStripeWebhookSignature(params.rawBody, params.signatureHeader, secret);
  if (!validSig) {
    throw new AppError(400, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed over raw payload");
  }

  let event: ParsedStripeEvent;
  try {
    event = JSON.parse(params.rawBody.toString("utf8")) as ParsedStripeEvent;
  } catch {
    throw new AppError(400, "INVALID_JSON", "Malformed JSON webhook body");
  }

  if (!event.id || !event.type) {
    throw new AppError(400, "INVALID_WEBHOOK_EVENT", "Webhook event id and type are required");
  }

  const obj = event.data?.object;
  const intentIdFromMeta = obj?.metadata?.fincore_payment_intent_id ?? null;
  const providerRef = obj?.id ?? null;

  const outcome = await withTransaction(async (client) => {
    const insertEventRes = await client.query<{ id: string }>(
      `INSERT INTO fincore.webhook_events (
         provider, event_id, event_type, payment_intent_id, signature_verified, processing_status, payload
       )
       VALUES ('stripe_test', $1, $2, $3, TRUE, 'received', $4::jsonb)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [event.id, event.type, intentIdFromMeta, JSON.stringify(event)]
    );

    if (!insertEventRes.rows[0]) {
      return { duplicate: true as const, financialEffectApplied: false };
    }

    const webhookRowId = insertEventRes.rows[0].id;

    // Locate payment intent by metadata ID or provider_reference
    const intentRes = await client.query<{
      id: string;
      reference: string;
      customer_id: string;
      customer_email: string;
      wallet_id: string;
      account_id: string;
      amount_paise: string;
      currency: string;
      status: string;
    }>(
      `SELECT pi.id, pi.reference, pi.customer_id, u.email AS customer_email, pi.wallet_id,
              w.account_id, pi.amount_paise::text, pi.currency, pi.status
       FROM fincore.payment_intents pi
       JOIN fincore.wallets w ON w.id = pi.wallet_id
       JOIN fincore.users u ON u.id = pi.customer_id
       WHERE ($1::uuid IS NOT NULL AND pi.id = $1::uuid)
          OR ($2::text IS NOT NULL AND pi.provider_reference = $2::text)
       FOR UPDATE OF pi`,
      [intentIdFromMeta, providerRef]
    );

    const intent = intentRes.rows[0];
    if (!intent) {
      await client.query(
        `UPDATE fincore.webhook_events
         SET processing_status = 'ignored', error_message = 'Matching FinCore payment_intent not found', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId]
      );
      return { duplicate: false as const, financialEffectApplied: false };
    }

    if (event.type === "payment_intent.payment_failed") {
      if (intent.status === "pending" || intent.status === "processing") {
        await client.query(
          `UPDATE fincore.payment_intents SET status = 'failed', updated_at = NOW() WHERE id = $1`,
          [intent.id]
        );
      }
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'processed', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false };
    }

    if (event.type !== "payment_intent.succeeded") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'ignored', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false };
    }

    if (intent.status === "succeeded") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'ignored',
             error_message = 'Payment intent already settled', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false };
    }

    if (intent.status !== "pending" && intent.status !== "processing") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'failed',
             error_message = $3, processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id, `Invalid state '${intent.status}' for settlement credit`]
      );
      throw new AppError(409, "INVALID_PAYMENT_INTENT_STATE", `Cannot credit payment intent in '${intent.status}' status`);
    }

    // Ensure SYSTEM_SANDBOX_TOPUP clearing/funding account exists
    let fundingAccountRes = await client.query<{ id: string }>(
      `SELECT id FROM fincore.accounts WHERE code = 'SYSTEM_SANDBOX_TOPUP'`
    );
    if (!fundingAccountRes.rows[0]) {
      fundingAccountRes = await client.query<{ id: string }>(
        `INSERT INTO fincore.accounts (code, account_type, normal_balance, currency, balance_paise)
         VALUES ('SYSTEM_SANDBOX_TOPUP', 'system_funding', 'debit', 'INR', 0)
         RETURNING id`
      );
    }
    const fundingAccountId = fundingAccountRes.rows[0].id;

    // Deterministic account row locking before double-entry posting
    const lockOrder = [fundingAccountId, intent.account_id].sort();
    await client.query(
      `SELECT id FROM fincore.accounts WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
      [lockOrder]
    );

    const txRef = `TXN-TOPUP-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const txRes = await client.query<{ id: string }>(
      `INSERT INTO fincore.transactions (
         reference, transaction_type, status, initiated_by_user_id,
         source_wallet_id, destination_wallet_id, amount_paise, currency, description
       )
       VALUES ($1, 'funding', 'completed', $2, NULL, $3, $4::bigint, 'INR', $5)
       RETURNING id`,
      [
        txRef,
        intent.customer_id,
        intent.wallet_id,
        intent.amount_paise,
        `Stripe test-mode top-up settlement (${intent.reference} / ${event.id})`,
      ]
    );
    const txId = txRes.rows[0].id;

    await client.query(
      `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
       VALUES
         ($1, $2, 'debit', $4::bigint, 'INR'),
         ($1, $3, 'credit', $4::bigint, 'INR')`,
      [txId, fundingAccountId, intent.account_id, intent.amount_paise]
    );

    await client.query(
      `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
      [fundingAccountId, intent.amount_paise]
    );
    await client.query(
      `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
      [intent.account_id, intent.amount_paise]
    );

    await client.query(
      `UPDATE fincore.payment_intents
       SET status = 'succeeded', provider_reference = COALESCE(provider_reference, $2), updated_at = NOW()
       WHERE id = $1`,
      [intent.id, providerRef]
    );

    await client.query(
      `UPDATE fincore.webhook_events
       SET payment_intent_id = $2, processing_status = 'processed', processed_at = NOW()
       WHERE id = $1`,
      [webhookRowId, intent.id]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'SANDBOX_TOPUP_SETTLED', 'payment_intent', $2, $3::jsonb, $4)`,
      [
        intent.customer_id,
        intent.id,
        JSON.stringify({ eventId: event.id, txReference: txRef, amountPaise: intent.amount_paise }),
        params.requestId ?? null,
      ]
    );

    return {
      duplicate: false as const,
      financialEffectApplied: true,
      transactionReference: txRef,
      customerEmail: intent.customer_email,
      paymentIntentId: intent.id,
      amountPaise: intent.amount_paise,
    };
  });

  if (outcome.financialEffectApplied && outcome.customerEmail) {
    // Asynchronous post-commit notification: failures never roll back or re-credit wallet
    await enqueueNotificationJob({
      channel: "email",
      recipient: outcome.customerEmail,
      eventType: "SANDBOX_TOPUP_SUCCEEDED",
      entityId: outcome.paymentIntentId,
      idempotencyKey: `notif-topup-${event.id}`,
      subject: `FinCore Sandbox Top-Up Settled (${outcome.transactionReference})`,
      message: `Simulated INR wallet top-up of ${outcome.amountPaise} paise succeeded cleanly (ref ${outcome.transactionReference}).`,
    });
  }

  return {
    received: true,
    eventId: event.id,
    eventType: event.type,
    duplicate: outcome.duplicate,
    financialEffectApplied: outcome.financialEffectApplied,
    transactionReference: outcome.transactionReference,
  };
}

export async function reconcileProviderPayments() {
  const pool = getDatabasePool();
  if (!pool) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
  }

  const intentsRes = await pool.query<{
    id: string;
    reference: string;
    amount_paise: string;
    status: string;
    provider: string;
    webhook_event_id: string | null;
    webhook_status: string | null;
  }>(`
    SELECT
      pi.id, pi.reference, pi.amount_paise::text, pi.status, pi.provider,
      we.event_id AS webhook_event_id, we.processing_status AS webhook_status
    FROM fincore.payment_intents pi
    LEFT JOIN LATERAL (
      SELECT event_id, processing_status
      FROM fincore.webhook_events
      WHERE payment_intent_id = pi.id
      ORDER BY created_at DESC
      LIMIT 1
    ) we ON TRUE
    ORDER BY pi.created_at DESC
    LIMIT 50
  `);

  return {
    simulatedPlatform: true,
    items: intentsRes.rows.map((r) => ({
      paymentIntentId: r.id,
      reference: r.reference,
      amountPaise: r.amount_paise,
      status: r.status,
      provider: r.provider,
      webhookEventId: r.webhook_event_id,
      webhookStatus: r.webhook_status,
      reconciled: r.status !== "succeeded" || r.webhook_status === "processed",
    })),
  };
}

export async function verifyAndSettleRazorpayCheckout(params: {
  paymentIntentId: string;
  userId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  requestId?: string;
}): Promise<{
  settled: boolean;
  alreadySettled: boolean;
  financialEffectApplied: boolean;
  transactionReference?: string;
  status: string;
}> {
  const cfg = getRazorpayConfig();
  if (!cfg.keyId || !cfg.keySecret) {
    throw new AppError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "Razorpay test credentials are not configured");
  }

  if (!verifyRazorpayCheckoutSignature(params.razorpayOrderId, params.razorpayPaymentId, params.razorpaySignature, cfg.keySecret)) {
    throw new AppError(400, "INVALID_PAYMENT_SIGNATURE", "Razorpay checkout signature verification failed");
  }

  const authHeader = `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64")}`;
  const providerRes = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(params.razorpayPaymentId)}`, {
    method: "GET",
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(8000),
  });

  if (!providerRes.ok) {
    throw new AppError(
      502,
      "RAZORPAY_VERIFICATION_FAILED",
      `Unable to verify payment with Razorpay Test API (HTTP ${providerRes.status})`
    );
  }

  const providerPayment = (await providerRes.json()) as {
    id: string;
    order_id?: string | null;
    amount: number;
    currency: string;
    status: string;
  };

  if (providerPayment.order_id !== params.razorpayOrderId) {
    throw new AppError(400, "PAYMENT_ORDER_MISMATCH", "Razorpay payment order_id does not match checkout order");
  }
  if (providerPayment.currency !== "INR") {
    throw new AppError(400, "CURRENCY_MISMATCH", "Only INR simulated payments are permitted");
  }
  if (providerPayment.status !== "captured") {
    throw new AppError(
      409,
      "PAYMENT_NOT_CAPTURED",
      `Razorpay payment status is '${providerPayment.status}', expected 'captured'`
    );
  }

  const outcome = await withTransaction(async (client) => {
    const intentRes = await client.query<LockedIntentRow>(
      `SELECT pi.id, pi.reference, pi.customer_id, u.email AS customer_email, pi.wallet_id,
              w.account_id, pi.amount_paise::text, pi.currency, pi.status, pi.provider_reference
       FROM fincore.payment_intents pi
       JOIN fincore.wallets w ON w.id = pi.wallet_id
       JOIN fincore.users u ON u.id = pi.customer_id
       WHERE pi.id = $1 AND pi.customer_id = $2
       FOR UPDATE OF pi`,
      [params.paymentIntentId, params.userId]
    );
    const intent = intentRes.rows[0];
    if (!intent) {
      throw new AppError(404, "PAYMENT_INTENT_NOT_FOUND", "Payment intent not found");
    }
    if (intent.provider_reference && intent.provider_reference !== params.razorpayOrderId) {
      throw new AppError(400, "ORDER_REFERENCE_MISMATCH", "Razorpay order does not match stored payment intent order");
    }
    if (BigInt(providerPayment.amount) !== BigInt(intent.amount_paise)) {
      throw new AppError(400, "AMOUNT_MISMATCH", "Provider captured amount does not match payment intent amount");
    }
    if (intent.status === "succeeded") {
      return { alreadySettled: true as const, financialEffectApplied: false as const, status: "succeeded" };
    }
    if (intent.status !== "pending" && intent.status !== "processing") {
      throw new AppError(409, "INVALID_PAYMENT_INTENT_STATE", `Cannot settle payment intent in '${intent.status}' status`);
    }

    const eventKey = `rzp_pay:${params.razorpayPaymentId}`;
    const dedup = await client.query<{ id: string }>(
      `INSERT INTO fincore.webhook_events (
         provider, event_id, event_type, payment_intent_id, signature_verified, processing_status, payload
       )
       VALUES ('razorpay_test', $1, 'checkout.verified', $2, TRUE, 'received', $3::jsonb)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [eventKey, intent.id, JSON.stringify({ orderId: params.razorpayOrderId, paymentId: params.razorpayPaymentId })]
    );
    if (!dedup.rows[0]) {
      return { alreadySettled: true as const, financialEffectApplied: false as const, status: intent.status };
    }

    const settled = await applyTopupCreditInTransaction({
      client,
      intent,
      providerLabel: "Razorpay",
      eventId: eventKey,
      providerRef: params.razorpayOrderId,
      webhookRowId: dedup.rows[0].id,
      requestId: params.requestId,
    });

    return {
      alreadySettled: false as const,
      financialEffectApplied: true as const,
      status: "succeeded",
      ...settled,
    };
  });

  if (outcome.financialEffectApplied && outcome.customerEmail) {
    await enqueueNotificationJob({
      channel: "email",
      recipient: outcome.customerEmail,
      eventType: "SANDBOX_TOPUP_SUCCEEDED",
      entityId: outcome.paymentIntentId,
      idempotencyKey: `notif-topup-${params.razorpayPaymentId}`,
      subject: `FinCore Wallet Top-Up Succeeded (${outcome.transactionReference})`,
      message: `Your simulated INR wallet top-up of ${outcome.amountPaise} paise via Razorpay Test Mode succeeded (ref ${outcome.transactionReference}).`,
    });
  }

  return {
    settled: outcome.status === "succeeded",
    alreadySettled: outcome.alreadySettled,
    financialEffectApplied: outcome.financialEffectApplied,
    transactionReference: outcome.financialEffectApplied ? outcome.transactionReference : undefined,
    status: outcome.status,
  };
}

export async function recordPaymentIntentFailure(params: {
  paymentIntentId: string;
  userId: string;
  reason?: string;
  providerPaymentId?: string;
  requestId?: string;
}): Promise<{ id: string; status: string }> {
  return withTransaction(async (client) => {
    const res = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM fincore.payment_intents WHERE id = $1 AND customer_id = $2 FOR UPDATE`,
      [params.paymentIntentId, params.userId]
    );
    const intent = res.rows[0];
    if (!intent) {
      throw new AppError(404, "PAYMENT_INTENT_NOT_FOUND", "Payment intent not found");
    }
    if (intent.status === "succeeded") {
      return intent;
    }
    const upd = await client.query<{ id: string; status: string }>(
      `UPDATE fincore.payment_intents SET status = 'failed', updated_at = NOW() WHERE id = $1 RETURNING id, status`,
      [intent.id]
    );
    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'PAYMENT_INTENT_FAILED', 'payment_intent', $2, $3::jsonb, $4)`,
      [
        params.userId,
        intent.id,
        JSON.stringify({
          reason: params.reason ?? "Customer cancelled or payment failed in test checkout",
          providerPaymentId: params.providerPaymentId ?? null,
        }),
        params.requestId ?? null,
      ]
    );
    return upd.rows[0];
  });
}

interface ParsedRazorpayWebhookEvent {
  event: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string | null;
        amount?: number;
        currency?: string;
        status?: string;
        notes?: { fincore_payment_intent_id?: string };
      };
    };
  };
}

export async function processRazorpayWebhookEvent(params: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  eventIdHeader?: string | undefined;
  webhookSecretOverride?: string;
  requestId?: string;
}): Promise<{
  received: true;
  eventId: string;
  eventType: string;
  duplicate: boolean;
  financialEffectApplied: boolean;
  transactionReference?: string;
}> {
  const cfg = getRazorpayConfig();
  const secret = params.webhookSecretOverride ?? cfg.webhookSecret;
  if (!secret) {
    throw new AppError(
      503,
      "WEBHOOK_SECRET_NOT_CONFIGURED",
      "Razorpay webhook secret (RAZORPAY_WEBHOOK_SECRET) is not configured"
    );
  }

  if (!verifyRazorpayWebhookSignature(params.rawBody, params.signatureHeader, secret)) {
    throw new AppError(400, "INVALID_WEBHOOK_SIGNATURE", "Razorpay webhook signature verification failed over raw payload");
  }

  let body: ParsedRazorpayWebhookEvent;
  try {
    body = JSON.parse(params.rawBody.toString("utf8")) as ParsedRazorpayWebhookEvent;
  } catch {
    throw new AppError(400, "INVALID_JSON", "Malformed JSON webhook body");
  }

  const paymentEntity = body.payload?.payment?.entity;
  if (!body.event || !paymentEntity?.id) {
    throw new AppError(400, "INVALID_WEBHOOK_EVENT", "Razorpay webhook event name and payment entity ID are required");
  }

  const eventKey = params.eventIdHeader?.trim() || `rzp_pay:${paymentEntity.id}`;
  const intentIdFromNote = paymentEntity.notes?.fincore_payment_intent_id ?? null;
  const orderId = paymentEntity.order_id ?? null;

  const outcome = await withTransaction(async (client) => {
    const insertEvent = await client.query<{ id: string }>(
      `INSERT INTO fincore.webhook_events (
         provider, event_id, event_type, payment_intent_id, signature_verified, processing_status, payload
       )
       VALUES ('razorpay_test', $1, $2, $3, TRUE, 'received', $4::jsonb)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [eventKey, body.event, intentIdFromNote, JSON.stringify(body)]
    );
    if (!insertEvent.rows[0]) {
      return { duplicate: true as const, financialEffectApplied: false as const };
    }
    const webhookRowId = insertEvent.rows[0].id;

    const intentRes = await client.query<LockedIntentRow>(
      `SELECT pi.id, pi.reference, pi.customer_id, u.email AS customer_email, pi.wallet_id,
              w.account_id, pi.amount_paise::text, pi.currency, pi.status, pi.provider_reference
       FROM fincore.payment_intents pi
       JOIN fincore.wallets w ON w.id = pi.wallet_id
       JOIN fincore.users u ON u.id = pi.customer_id
       WHERE ($1::uuid IS NOT NULL AND pi.id = $1::uuid)
          OR ($2::text IS NOT NULL AND pi.provider_reference = $2::text)
       FOR UPDATE OF pi`,
      [intentIdFromNote, orderId]
    );
    const intent = intentRes.rows[0];
    if (!intent) {
      await client.query(
        `UPDATE fincore.webhook_events
         SET processing_status = 'ignored', error_message = 'Matching FinCore payment_intent not found', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId]
      );
      return { duplicate: false as const, financialEffectApplied: false as const };
    }

    if (body.event === "payment.failed") {
      if (intent.status === "pending" || intent.status === "processing") {
        await client.query(
          `UPDATE fincore.payment_intents SET status = 'failed', updated_at = NOW() WHERE id = $1`,
          [intent.id]
        );
      }
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'processed', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false as const };
    }

    if (body.event !== "payment.captured" && body.event !== "order.paid") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'ignored', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false as const };
    }

    if (intent.status === "succeeded") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'ignored', error_message = 'Payment intent already settled', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      return { duplicate: false as const, financialEffectApplied: false as const };
    }

    if (intent.status !== "pending" && intent.status !== "processing") {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'failed', error_message = $3, processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id, `Invalid state '${intent.status}' for settlement credit`]
      );
      throw new AppError(409, "INVALID_PAYMENT_INTENT_STATE", `Cannot credit payment intent in '${intent.status}' status`);
    }

    if (paymentEntity.currency?.toUpperCase() !== "INR" || BigInt(paymentEntity.amount ?? 0) !== BigInt(intent.amount_paise)) {
      await client.query(
        `UPDATE fincore.webhook_events
         SET payment_intent_id = $2, processing_status = 'failed', error_message = 'Amount or currency mismatch', processed_at = NOW()
         WHERE id = $1`,
        [webhookRowId, intent.id]
      );
      throw new AppError(400, "AMOUNT_MISMATCH", "Webhook payment amount/currency does not match payment intent");
    }

    const settled = await applyTopupCreditInTransaction({
      client,
      intent,
      providerLabel: "Razorpay",
      eventId: eventKey,
      providerRef: orderId,
      webhookRowId,
      requestId: params.requestId,
    });

    return {
      duplicate: false as const,
      financialEffectApplied: true as const,
      ...settled,
    };
  });

  if (outcome.financialEffectApplied && outcome.customerEmail) {
    await enqueueNotificationJob({
      channel: "email",
      recipient: outcome.customerEmail,
      eventType: "SANDBOX_TOPUP_SUCCEEDED",
      entityId: outcome.paymentIntentId,
      idempotencyKey: `notif-topup-${paymentEntity.id}`,
      subject: `FinCore Wallet Top-Up Succeeded (${outcome.transactionReference})`,
      message: `Your simulated INR wallet top-up of ${outcome.amountPaise} paise via Razorpay webhook succeeded (ref ${outcome.transactionReference}).`,
    });
  }

  return {
    received: true,
    eventId: eventKey,
    eventType: body.event,
    duplicate: outcome.duplicate,
    financialEffectApplied: outcome.financialEffectApplied,
    transactionReference: outcome.financialEffectApplied ? outcome.transactionReference : undefined,
  };
}
