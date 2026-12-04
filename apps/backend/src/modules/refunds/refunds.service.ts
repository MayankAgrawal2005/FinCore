import crypto from "node:crypto";
import { withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";
import { parsePositivePaise } from "../../utils/money.js";

export interface ExecuteRefundInput {
  actorUserId: string;
  originalTransactionId: string;
  amountPaise: string | number;
  reason: string;
  idempotencyKey: string;
  requestId?: string;
}

export interface RefundRecord {
  id: string;
  refundReference: string;
  originalTransactionId: string;
  refundTransactionId: string;
  refundTransactionReference: string;
  amountPaise: string;
  currency: string;
  reason: string;
  status: string;
  createdAt: string;
}

export async function executeRefund(
  input: ExecuteRefundInput
): Promise<{ idempotentReplay: boolean; refund: RefundRecord }> {
  const refundAmount = parsePositivePaise(input.amountPaise);
  const trimmedReason = input.reason.trim();
  const trimmedKey = input.idempotencyKey.trim();

  if (trimmedReason.length < 5) {
    throw new AppError(400, "INVALID_REASON", "Refund reason must be at least 5 characters");
  }
  if (!trimmedKey || trimmedKey.length > 128) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "A valid idempotencyKey (1-128 chars) is required");
  }

  return withTransaction(async (client) => {
    const fingerprint = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          originalTransactionId: input.originalTransactionId,
          amountPaise: refundAmount.toString(),
          reason: trimmedReason,
        })
      )
      .digest("hex");

    const existingIdemRes = await client.query<{
      id: string;
      refund_reference: string;
      original_transaction_id: string;
      refund_transaction_id: string;
      refund_tx_reference: string;
      amount_paise: string;
      currency: string;
      reason: string;
      status: string;
      request_fingerprint: string | null;
      created_at: string;
    }>(
      `SELECT r.id, r.refund_reference, r.original_transaction_id, r.refund_transaction_id,
              t.reference AS refund_tx_reference, r.amount_paise::text, r.currency,
              r.reason, r.status, r.request_fingerprint, r.created_at
       FROM fincore.refunds r
       JOIN fincore.transactions t ON t.id = r.refund_transaction_id
       WHERE r.initiated_by_user_id = $1 AND r.idempotency_key = $2`,
      [input.actorUserId, trimmedKey]
    );

    if (existingIdemRes.rows[0]) {
      const existing = existingIdemRes.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key was already used with different refund parameters"
        );
      }

      return {
        idempotentReplay: true,
        refund: {
          id: existing.id,
          refundReference: existing.refund_reference,
          originalTransactionId: existing.original_transaction_id,
          refundTransactionId: existing.refund_transaction_id,
          refundTransactionReference: existing.refund_tx_reference,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          reason: existing.reason,
          status: existing.status,
          createdAt: existing.created_at,
        },
      };
    }

    // Lock original transaction row to serialize simultaneous refund/reversal attempts
    const origRes = await client.query<{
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
      [input.originalTransactionId]
    );

    const original = origRes.rows[0];
    if (!original) {
      throw new AppError(404, "TRANSACTION_NOT_FOUND", "Original transaction not found");
    }

    if (
      original.transaction_type !== "transfer" ||
      original.status !== "completed" ||
      !original.source_wallet_id
    ) {
      throw new AppError(
        400,
        "INELIGIBLE_TRANSACTION",
        "Only completed wallet-to-wallet transfer transactions are eligible for simulated refunds"
      );
    }

    const revRes = await client.query<{ id: string }>(
      `SELECT id FROM fincore.reversals WHERE original_transaction_id = $1`,
      [original.id]
    );
    if (revRes.rows[0]) {
      throw new AppError(
        409,
        "ALREADY_REVERSED",
        "Cannot refund a transaction that has already been reversed"
      );
    }

    const refundedSumRes = await client.query<{ refunded_paise: string }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::text AS refunded_paise
       FROM fincore.refunds
       WHERE original_transaction_id = $1 AND status = 'completed'`,
      [original.id]
    );
    const refundedSoFar = BigInt(refundedSumRes.rows[0]?.refunded_paise ?? "0");
    const originalAmount = BigInt(original.amount_paise);

    if (refundedSoFar + refundAmount > originalAmount) {
      throw new AppError(
        409,
        "REFUND_EXCEEDS_ORIGINAL",
        "Requested refund exceeds remaining refundable transaction amount"
      );
    }

    // Money returns from original destination wallet (debited) to original source wallet (credited)
    const walletsRes = await client.query<{
      id: string;
      account_id: string;
      wallet_code: string;
      status: string;
    }>(
      `SELECT id, account_id, wallet_code, status
       FROM fincore.wallets
       WHERE id = ANY($1::uuid[])`,
      [[original.source_wallet_id, original.destination_wallet_id]]
    );

    const originalSenderWallet = walletsRes.rows.find((w) => w.id === original.source_wallet_id);
    const originalRecipientWallet = walletsRes.rows.find((w) => w.id === original.destination_wallet_id);

    if (!originalSenderWallet || !originalRecipientWallet) {
      throw new AppError(404, "WALLET_NOT_FOUND", "Participant wallet missing");
    }
    if (originalSenderWallet.status !== "active" || originalRecipientWallet.status !== "active") {
      throw new AppError(400, "WALLET_INACTIVE", "Both participant wallets must be active for refund");
    }

    const lockOrder = [originalSenderWallet.account_id, originalRecipientWallet.account_id].sort();
    const lockedAccounts = await client.query<{
      id: string;
      balance_paise: string;
      held_balance_paise: string;
    }>(
      `SELECT id, balance_paise::text, held_balance_paise::text
       FROM fincore.accounts
       WHERE id = ANY($1::uuid[])
       ORDER BY id ASC
       FOR UPDATE`,
      [lockOrder]
    );

    const recipientAccount = lockedAccounts.rows.find(
      (row) => row.id === originalRecipientWallet.account_id
    );
    if (!recipientAccount) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Recipient ledger account missing");
    }
    const availableRecipientBalance =
      BigInt(recipientAccount.balance_paise) - BigInt(recipientAccount.held_balance_paise);
    if (availableRecipientBalance < refundAmount) {
      throw new AppError(
        400,
        "INSUFFICIENT_FUNDS",
        "Original recipient wallet has insufficient available simulated funds for this refund"
      );
    }

    const refundTxReference = `TXN-RFD-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const refundReference = `RFD-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const refundTxRes = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO fincore.transactions (
         reference, transaction_type, status, initiated_by_user_id,
         source_wallet_id, destination_wallet_id, amount_paise, currency,
         description, related_transaction_id
       )
       VALUES ($1, 'refund', 'completed', $2, $3, $4, $5::bigint, 'INR', $6, $7)
       RETURNING id, created_at`,
      [
        refundTxReference,
        input.actorUserId,
        originalRecipientWallet.id,
        originalSenderWallet.id,
        refundAmount.toString(),
        `Simulated refund for ${original.reference}: ${trimmedReason}`,
        original.id,
      ]
    );
    const refundTransactionId = refundTxRes.rows[0].id;

    await client.query(
      `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
       VALUES
         ($1, $2, 'debit', $4::bigint, 'INR'),
         ($1, $3, 'credit', $4::bigint, 'INR')`,
      [
        refundTransactionId,
        originalRecipientWallet.account_id,
        originalSenderWallet.account_id,
        refundAmount.toString(),
      ]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise - $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [originalRecipientWallet.account_id, refundAmount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise + $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [originalSenderWallet.account_id, refundAmount.toString()]
    );

    const refundInsertRes = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO fincore.refunds (
         refund_reference, original_transaction_id, refund_transaction_id,
         initiated_by_user_id, amount_paise, currency, reason, status,
         idempotency_key, request_fingerprint
       )
       VALUES ($1, $2, $3, $4, $5::bigint, 'INR', $6, 'completed', $7, $8)
       RETURNING id, created_at`,
      [
        refundReference,
        original.id,
        refundTransactionId,
        input.actorUserId,
        refundAmount.toString(),
        trimmedReason,
        trimmedKey,
        fingerprint,
      ]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'REFUND_COMPLETED', 'refund', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        refundInsertRes.rows[0].id,
        JSON.stringify({
          refundReference,
          originalTransactionId: original.id,
          refundTransactionId,
          amountPaise: refundAmount.toString(),
        }),
        input.requestId ?? null,
      ]
    );

    return {
      idempotentReplay: false,
      refund: {
        id: refundInsertRes.rows[0].id,
        refundReference,
        originalTransactionId: original.id,
        refundTransactionId,
        refundTransactionReference: refundTxReference,
        amountPaise: refundAmount.toString(),
        currency: "INR",
        reason: trimmedReason,
        status: "completed",
        createdAt: refundInsertRes.rows[0].created_at,
      },
    };
  });
}
