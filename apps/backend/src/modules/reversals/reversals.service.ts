import crypto from "node:crypto";
import { withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";

export interface ExecuteReversalInput {
  actorUserId: string;
  originalTransactionId: string;
  reason: string;
  idempotencyKey: string;
  requestId?: string;
}

export interface ReversalRecord {
  id: string;
  reversalReference: string;
  originalTransactionId: string;
  reversalTransactionId: string;
  reversalTransactionReference: string;
  amountPaise: string;
  currency: string;
  reason: string;
  status: string;
  createdAt: string;
}

export async function executeReversal(
  input: ExecuteReversalInput
): Promise<{ idempotentReplay: boolean; reversal: ReversalRecord }> {
  const trimmedReason = input.reason.trim();
  const trimmedKey = input.idempotencyKey.trim();

  if (trimmedReason.length < 5) {
    throw new AppError(400, "INVALID_REASON", "Reversal reason must be at least 5 characters");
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
          reason: trimmedReason,
        })
      )
      .digest("hex");

    const existingIdemRes = await client.query<{
      id: string;
      reversal_reference: string;
      original_transaction_id: string;
      reversal_transaction_id: string;
      reversal_tx_reference: string;
      amount_paise: string;
      currency: string;
      reason: string;
      status: string;
      request_fingerprint: string | null;
      created_at: string;
    }>(
      `SELECT rev.id, rev.reversal_reference, rev.original_transaction_id, rev.reversal_transaction_id,
              t.reference AS reversal_tx_reference, rev.amount_paise::text, rev.currency,
              rev.reason, rev.status, rev.request_fingerprint, rev.created_at
       FROM fincore.reversals rev
       JOIN fincore.transactions t ON t.id = rev.reversal_transaction_id
       WHERE rev.initiated_by_user_id = $1 AND rev.idempotency_key = $2`,
      [input.actorUserId, trimmedKey]
    );

    if (existingIdemRes.rows[0]) {
      const existing = existingIdemRes.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key was already used with different reversal parameters"
        );
      }

      return {
        idempotentReplay: true,
        reversal: {
          id: existing.id,
          reversalReference: existing.reversal_reference,
          originalTransactionId: existing.original_transaction_id,
          reversalTransactionId: existing.reversal_transaction_id,
          reversalTransactionReference: existing.reversal_tx_reference,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          reason: existing.reason,
          status: existing.status,
          createdAt: existing.created_at,
        },
      };
    }

    // Lock original transaction row to serialize concurrent reversal/refund operations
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
        "Only completed wallet-to-wallet transfer transactions are eligible for reversal"
      );
    }

    const existingRevRes = await client.query<{ id: string }>(
      `SELECT id FROM fincore.reversals WHERE original_transaction_id = $1`,
      [original.id]
    );
    if (existingRevRes.rows[0]) {
      throw new AppError(409, "ALREADY_REVERSED", "This transaction has already been reversed");
    }

    const existingRefundsRes = await client.query<{ refunded_paise: string }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::text AS refunded_paise
       FROM fincore.refunds
       WHERE original_transaction_id = $1 AND status = 'completed'`,
      [original.id]
    );
    if (BigInt(existingRefundsRes.rows[0]?.refunded_paise ?? "0") > 0n) {
      throw new AppError(
        409,
        "CANNOT_REVERSE_REFUNDED_TRANSACTION",
        "Cannot reverse a transaction that already has completed refunds; issue a remaining partial refund instead"
      );
    }

    const reversalAmount = BigInt(original.amount_paise);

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
      throw new AppError(400, "WALLET_INACTIVE", "Both participant wallets must be active for reversal");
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
    if (availableRecipientBalance < reversalAmount) {
      throw new AppError(
        400,
        "INSUFFICIENT_FUNDS",
        "Recipient account has insufficient available simulated funds for this reversal"
      );
    }

    const reversalTxReference = `TXN-REV-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const reversalReference = `REV-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const revTxRes = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO fincore.transactions (
         reference, transaction_type, status, initiated_by_user_id,
         source_wallet_id, destination_wallet_id, amount_paise, currency,
         description, related_transaction_id
       )
       VALUES ($1, 'reversal', 'completed', $2, $3, $4, $5::bigint, 'INR', $6, $7)
       RETURNING id, created_at`,
      [
        reversalTxReference,
        input.actorUserId,
        originalRecipientWallet.id,
        originalSenderWallet.id,
        reversalAmount.toString(),
        `Simulated reversal of ${original.reference}: ${trimmedReason}`,
        original.id,
      ]
    );
    const reversalTransactionId = revTxRes.rows[0].id;

    await client.query(
      `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
       VALUES
         ($1, $2, 'debit', $4::bigint, 'INR'),
         ($1, $3, 'credit', $4::bigint, 'INR')`,
      [
        reversalTransactionId,
        originalRecipientWallet.account_id,
        originalSenderWallet.account_id,
        reversalAmount.toString(),
      ]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise - $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [originalRecipientWallet.account_id, reversalAmount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise + $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [originalSenderWallet.account_id, reversalAmount.toString()]
    );

    const revInsertRes = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO fincore.reversals (
         reversal_reference, original_transaction_id, reversal_transaction_id,
         initiated_by_user_id, amount_paise, currency, reason, status,
         idempotency_key, request_fingerprint
       )
       VALUES ($1, $2, $3, $4, $5::bigint, 'INR', $6, 'completed', $7, $8)
       RETURNING id, created_at`,
      [
        reversalReference,
        original.id,
        reversalTransactionId,
        input.actorUserId,
        reversalAmount.toString(),
        trimmedReason,
        trimmedKey,
        fingerprint,
      ]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'REVERSAL_COMPLETED', 'reversal', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        revInsertRes.rows[0].id,
        JSON.stringify({
          reversalReference,
          originalTransactionId: original.id,
          reversalTransactionId,
          amountPaise: reversalAmount.toString(),
        }),
        input.requestId ?? null,
      ]
    );

    return {
      idempotentReplay: false,
      reversal: {
        id: revInsertRes.rows[0].id,
        reversalReference,
        originalTransactionId: original.id,
        reversalTransactionId,
        reversalTransactionReference: reversalTxReference,
        amountPaise: reversalAmount.toString(),
        currency: "INR",
        reason: trimmedReason,
        status: "completed",
        createdAt: revInsertRes.rows[0].created_at,
      },
    };
  });
}
