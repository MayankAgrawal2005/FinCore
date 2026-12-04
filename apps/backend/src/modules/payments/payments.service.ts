import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";
import { enqueueNotificationJob } from "../notifications/notifications.service.js";

const WEBHOOK_TOLERANCE_SECONDS = 300;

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
