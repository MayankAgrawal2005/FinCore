import crypto from "node:crypto";
import { withTransaction } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";
import { formatInrFromPaise, parsePositivePaise } from "../../utils/money.js";

export interface ExecuteTransferInput {
  userId: string;
  beneficiaryId?: string;
  recipientWalletCode?: string;
  amountPaise: string | number;
  description?: string;
  idempotencyKey: string;
  requestId?: string;
}

export interface TransferResult {
  idempotentReplay: boolean;
  transaction: {
    id: string;
    reference: string;
    status: string;
    transactionType: string;
    amountPaise: string;
    currency: string;
    description: string | null;
    sourceWalletCode: string;
    destinationWalletCode: string;
    createdAt: string;
  };
}

export async function executeTransfer(input: ExecuteTransferInput): Promise<TransferResult> {
  const amount = parsePositivePaise(input.amountPaise);
  const normalizedDescription = input.description?.trim() ? input.description.trim() : null;
  const trimmedKey = input.idempotencyKey.trim();

  if (!trimmedKey || trimmedKey.length > 128) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "A valid idempotencyKey (1-128 chars) is required");
  }

  return withTransaction(async (client) => {
    const senderRes = await client.query<{
      wallet_id: string;
      wallet_code: string;
      wallet_status: string;
      account_id: string;
    }>(
      `SELECT w.id AS wallet_id, w.wallet_code, w.status AS wallet_status, w.account_id
       FROM fincore.wallets w
       WHERE w.user_id = $1`,
      [input.userId]
    );

    const sender = senderRes.rows[0];
    if (!sender) {
      throw new AppError(404, "WALLET_NOT_FOUND", "Sender wallet not found");
    }
    if (sender.wallet_status !== "active") {
      throw new AppError(400, "WALLET_INACTIVE", "Sender wallet is not active");
    }

    let recipient:
      | { wallet_id: string; wallet_code: string; wallet_status: string; account_id: string }
      | undefined;

    if (input.beneficiaryId) {
      const benRes = await client.query<{
        wallet_id: string;
        wallet_code: string;
        wallet_status: string;
        account_id: string;
      }>(
        `SELECT w.id AS wallet_id, w.wallet_code, w.status AS wallet_status, w.account_id
         FROM fincore.beneficiaries b
         JOIN fincore.wallets w ON w.id = b.recipient_wallet_id
         WHERE b.id = $1 AND b.owner_user_id = $2`,
        [input.beneficiaryId, input.userId]
      );
      recipient = benRes.rows[0];
      if (!recipient) {
        throw new AppError(404, "BENEFICIARY_NOT_FOUND", "Selected beneficiary was not found");
      }
    } else if (input.recipientWalletCode) {
      const walRes = await client.query<{
        wallet_id: string;
        wallet_code: string;
        wallet_status: string;
        account_id: string;
      }>(
        `SELECT w.id AS wallet_id, w.wallet_code, w.status AS wallet_status, w.account_id
         FROM fincore.wallets w
         WHERE UPPER(w.wallet_code) = $1`,
        [input.recipientWalletCode.trim().toUpperCase()]
      );
      recipient = walRes.rows[0];
      if (!recipient) {
        throw new AppError(404, "RECIPIENT_NOT_FOUND", "Recipient wallet not found");
      }
    } else {
      throw new AppError(400, "RECIPIENT_REQUIRED", "Provide either beneficiaryId or recipientWalletCode");
    }

    if (recipient.wallet_status !== "active") {
      throw new AppError(400, "RECIPIENT_WALLET_INACTIVE", "Recipient wallet is not active");
    }

    if (sender.wallet_id === recipient.wallet_id) {
      throw new AppError(400, "SELF_TRANSFER_NOT_ALLOWED", "Cannot transfer simulated funds to your own wallet");
    }

    const fingerprint = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          sourceWalletId: sender.wallet_id,
          destinationWalletId: recipient.wallet_id,
          amountPaise: amount.toString(),
          description: normalizedDescription,
        })
      )
      .digest("hex");

    const existingIdem = await client.query<{
      id: string;
      reference: string;
      status: string;
      transaction_type: string;
      amount_paise: string;
      currency: string;
      description: string | null;
      request_fingerprint: string | null;
      created_at: string;
    }>(
      `SELECT id, reference, status, transaction_type, amount_paise::text, currency, description, request_fingerprint, created_at
       FROM fincore.transactions
       WHERE initiated_by_user_id = $1 AND idempotency_key = $2`,
      [input.userId, trimmedKey]
    );

    if (existingIdem.rows[0]) {
      const existing = existingIdem.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key was already used with different transfer parameters"
        );
      }

      return {
        idempotentReplay: true,
        transaction: {
          id: existing.id,
          reference: existing.reference,
          status: existing.status,
          transactionType: existing.transaction_type,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          description: existing.description,
          sourceWalletCode: sender.wallet_code,
          destinationWalletCode: recipient.wallet_code,
          createdAt: existing.created_at,
        },
      };
    }

    // Deterministic row locking on accounts to avoid deadlocks under concurrent transfers
    const lockOrder = [sender.account_id, recipient.account_id].sort();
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

    const senderAccount = lockedAccounts.rows.find((row) => row.id === sender.account_id);
    if (!senderAccount) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Sender ledger account missing");
    }

    const totalBalance = BigInt(senderAccount.balance_paise);
    const heldBalance = BigInt(senderAccount.held_balance_paise);
    const availableBalance = totalBalance - heldBalance;
    if (availableBalance < amount) {
      const message =
        heldBalance > 0n
          ? `Your total balance is ${formatInrFromPaise(totalBalance)}, but ${formatInrFromPaise(heldBalance)} is temporarily on hold. Your available balance is ${formatInrFromPaise(availableBalance)}.`
          : `Insufficient available balance. Your available balance is ${formatInrFromPaise(availableBalance)}.`;
      throw new AppError(400, "INSUFFICIENT_FUNDS", message, {
        totalBalancePaise: senderAccount.balance_paise,
        heldBalancePaise: senderAccount.held_balance_paise,
        availableBalancePaise: availableBalance.toString(),
      });
    }

    const reference = `TXN-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const txRes = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO fincore.transactions (
         reference, transaction_type, status, initiated_by_user_id,
         source_wallet_id, destination_wallet_id, amount_paise, currency,
         description, idempotency_key, request_fingerprint
       )
       VALUES ($1, 'transfer', 'completed', $2, $3, $4, $5::bigint, 'INR', $6, $7, $8)
       RETURNING id, created_at`,
      [
        reference,
        input.userId,
        sender.wallet_id,
        recipient.wallet_id,
        amount.toString(),
        normalizedDescription,
        trimmedKey,
        fingerprint,
      ]
    );

    const transactionId = txRes.rows[0].id;

    await client.query(
      `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
       VALUES
         ($1, $2, 'debit', $4::bigint, 'INR'),
         ($1, $3, 'credit', $4::bigint, 'INR')`,
      [transactionId, sender.account_id, recipient.account_id, amount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise - $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [sender.account_id, amount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise + $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [recipient.account_id, amount.toString()]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'TRANSFER_COMPLETED', 'transaction', $2, $3::jsonb, $4)`,
      [
        input.userId,
        transactionId,
        JSON.stringify({
          reference,
          amountPaise: amount.toString(),
          sourceWalletCode: sender.wallet_code,
          destinationWalletCode: recipient.wallet_code,
        }),
        input.requestId ?? null,
      ]
    );

    return {
      idempotentReplay: false,
      transaction: {
        id: transactionId,
        reference,
        status: "completed",
        transactionType: "transfer",
        amountPaise: amount.toString(),
        currency: "INR",
        description: normalizedDescription,
        sourceWalletCode: sender.wallet_code,
        destinationWalletCode: recipient.wallet_code,
        createdAt: txRes.rows[0].created_at,
      },
    };
  });
}
