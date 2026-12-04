import crypto from "node:crypto";
import { withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";

export type SettlementStatus = "pending" | "processing" | "settled" | "failed" | "cancelled";

export interface SettlementRecord {
  id: string;
  settlementReference: string;
  transactionId: string;
  transactionReference: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountPaise: string;
  currency: string;
  status: SettlementStatus;
  settlementChannel: string;
  failureReason: string | null;
  settledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_SETTLEMENT_TRANSITIONS: Record<SettlementStatus, ReadonlySet<SettlementStatus>> = {
  pending: new Set(["processing", "cancelled"]),
  processing: new Set(["settled", "failed"]),
  settled: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

export async function createSettlement(input: {
  actorUserId: string;
  transactionId: string;
  idempotencyKey: string;
  requestId?: string;
}): Promise<{ idempotentReplay: boolean; settlement: SettlementRecord }> {
  const trimmedKey = input.idempotencyKey.trim();
  if (!trimmedKey || trimmedKey.length > 128) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "A valid idempotencyKey (1-128 chars) is required");
  }

  return withTransaction(async (client) => {
    const fingerprint = crypto
      .createHash("sha256")
      .update(JSON.stringify({ transactionId: input.transactionId }))
      .digest("hex");

    const idemRes = await client.query<{
      id: string;
      settlement_reference: string;
      transaction_id: string;
      source_account_id: string;
      destination_account_id: string;
      amount_paise: string;
      currency: string;
      status: SettlementStatus;
      settlement_channel: string;
      failure_reason: string | null;
      settled_at: string | null;
      request_fingerprint: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, settlement_reference, transaction_id, source_account_id, destination_account_id,
              amount_paise::text, currency, status, settlement_channel, failure_reason, settled_at,
              request_fingerprint, created_at, updated_at
       FROM fincore.settlements
       WHERE initiated_by_user_id = $1 AND idempotency_key = $2`,
      [input.actorUserId, trimmedKey]
    );

    if (idemRes.rows[0]) {
      const existing = idemRes.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key already used for a different settlement request"
        );
      }

      const txRefRes = await client.query<{ reference: string }>(
        `SELECT reference FROM fincore.transactions WHERE id = $1`,
        [existing.transaction_id]
      );

      return {
        idempotentReplay: true,
        settlement: {
          id: existing.id,
          settlementReference: existing.settlement_reference,
          transactionId: existing.transaction_id,
          transactionReference: txRefRes.rows[0]?.reference ?? "",
          sourceAccountId: existing.source_account_id,
          destinationAccountId: existing.destination_account_id,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          status: existing.status,
          settlementChannel: existing.settlement_channel,
          failureReason: existing.failure_reason,
          settledAt: existing.settled_at,
          createdAt: existing.created_at,
          updatedAt: existing.updated_at,
        },
      };
    }

    const txRes = await client.query<{
      id: string;
      reference: string;
      transaction_type: string;
      status: string;
      source_wallet_id: string | null;
      destination_wallet_id: string;
      amount_paise: string;
    }>(
      `SELECT id, reference, transaction_type, status, source_wallet_id, destination_wallet_id, amount_paise::text
       FROM fincore.transactions
       WHERE id = $1
       FOR UPDATE`,
      [input.transactionId]
    );

    const tx = txRes.rows[0];
    if (!tx) {
      throw new AppError(404, "TRANSACTION_NOT_FOUND", "Transaction not found");
    }
    if (tx.status !== "completed" || !tx.source_wallet_id || tx.transaction_type !== "transfer") {
      throw new AppError(
        400,
        "INELIGIBLE_TRANSACTION",
        "Only completed wallet-to-wallet transfers are eligible for internal settlement tracking"
      );
    }

    const existingSettlementRes = await client.query<{ id: string }>(
      `SELECT id FROM fincore.settlements WHERE transaction_id = $1`,
      [tx.id]
    );
    if (existingSettlementRes.rows[0]) {
      throw new AppError(
        409,
        "DUPLICATE_SETTLEMENT",
        "An internal settlement record already exists for this transaction"
      );
    }

    const walletsRes = await client.query<{ id: string; account_id: string }>(
      `SELECT id, account_id FROM fincore.wallets WHERE id = ANY($1::uuid[])`,
      [[tx.source_wallet_id, tx.destination_wallet_id]]
    );
    const sourceAcct = walletsRes.rows.find((w) => w.id === tx.source_wallet_id)?.account_id;
    const destAcct = walletsRes.rows.find((w) => w.id === tx.destination_wallet_id)?.account_id;
    if (!sourceAcct || !destAcct) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Participant settlement accounts missing");
    }

    const settlementReference = `STL-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const insertRes = await client.query<{
      id: string;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO fincore.settlements (
         settlement_reference, transaction_id, source_account_id, destination_account_id,
         initiated_by_user_id, amount_paise, currency, status, settlement_channel,
         idempotency_key, request_fingerprint
       )
       VALUES ($1, $2, $3, $4, $5, $6::bigint, 'INR', 'pending', 'internal_simulated', $7, $8)
       RETURNING id, created_at, updated_at`,
      [settlementReference, tx.id, sourceAcct, destAcct, input.actorUserId, tx.amount_paise, trimmedKey, fingerprint]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'SETTLEMENT_CREATED', 'settlement', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        insertRes.rows[0].id,
        JSON.stringify({
          settlementReference,
          transactionId: tx.id,
          transactionReference: tx.reference,
          amountPaise: tx.amount_paise,
          channel: "internal_simulated",
        }),
        input.requestId ?? null,
      ]
    );

    return {
      idempotentReplay: false,
      settlement: {
        id: insertRes.rows[0].id,
        settlementReference,
        transactionId: tx.id,
        transactionReference: tx.reference,
        sourceAccountId: sourceAcct,
        destinationAccountId: destAcct,
        amountPaise: tx.amount_paise,
        currency: "INR",
        status: "pending",
        settlementChannel: "internal_simulated",
        failureReason: null,
        settledAt: null,
        createdAt: insertRes.rows[0].created_at,
        updatedAt: insertRes.rows[0].updated_at,
      },
    };
  });
}

export async function transitionSettlement(input: {
  actorUserId: string;
  settlementId: string;
  nextStatus: SettlementStatus;
  failureReason?: string;
  requestId?: string;
}): Promise<SettlementRecord> {
  return withTransaction(async (client) => {
    const existingRes = await client.query<{
      id: string;
      settlement_reference: string;
      transaction_id: string;
      tx_reference: string;
      source_account_id: string;
      destination_account_id: string;
      amount_paise: string;
      currency: string;
      status: SettlementStatus;
      settlement_channel: string;
      failure_reason: string | null;
      settled_at: string | null;
      created_at: string;
    }>(
      `SELECT s.id, s.settlement_reference, s.transaction_id, t.reference AS tx_reference,
              s.source_account_id, s.destination_account_id, s.amount_paise::text, s.currency,
              s.status, s.settlement_channel, s.failure_reason, s.settled_at, s.created_at
       FROM fincore.settlements s
       JOIN fincore.transactions t ON t.id = s.transaction_id
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [input.settlementId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, "SETTLEMENT_NOT_FOUND", "Settlement record not found");
    }

    const allowed = VALID_SETTLEMENT_TRANSITIONS[existing.status];
    if (!allowed.has(input.nextStatus)) {
      throw new AppError(
        409,
        "INVALID_SETTLEMENT_TRANSITION",
        `Cannot transition settlement from '${existing.status}' to '${input.nextStatus}'`
      );
    }

    if (input.nextStatus === "failed" && !input.failureReason?.trim()) {
      throw new AppError(400, "FAILURE_REASON_REQUIRED", "Provide a failureReason when marking settlement failed");
    }

    const normalizedFailure =
      input.nextStatus === "failed" ? input.failureReason!.trim() : existing.failure_reason;

    const updateRes = await client.query<{ settled_at: string | null; updated_at: string }>(
      `UPDATE fincore.settlements
       SET status = $2,
           failure_reason = $3,
           settled_at = CASE WHEN $2 = 'settled' THEN NOW() ELSE settled_at END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING settled_at, updated_at`,
      [existing.id, input.nextStatus, normalizedFailure]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'SETTLEMENT_STATE_UPDATED', 'settlement', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        existing.id,
        JSON.stringify({
          settlementReference: existing.settlement_reference,
          previousStatus: existing.status,
          nextStatus: input.nextStatus,
          failureReason: normalizedFailure,
        }),
        input.requestId ?? null,
      ]
    );

    return {
      id: existing.id,
      settlementReference: existing.settlement_reference,
      transactionId: existing.transaction_id,
      transactionReference: existing.tx_reference,
      sourceAccountId: existing.source_account_id,
      destinationAccountId: existing.destination_account_id,
      amountPaise: existing.amount_paise,
      currency: existing.currency,
      status: input.nextStatus,
      settlementChannel: existing.settlement_channel,
      failureReason: normalizedFailure,
      settledAt: updateRes.rows[0].settled_at,
      createdAt: existing.created_at,
      updatedAt: updateRes.rows[0].updated_at,
    };
  });
}
