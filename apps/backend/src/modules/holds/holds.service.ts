import crypto from "node:crypto";
import { withTransaction } from "../../database/pool.js";
import { type UserRole } from "../../database/seed.js";
import { AppError } from "../../utils/errors.js";
import { parsePositivePaise } from "../../utils/money.js";

export interface HoldRecord {
  id: string;
  holdReference: string;
  accountId: string;
  walletId: string;
  walletCode: string;
  destinationWalletId: string | null;
  destinationWalletCode: string | null;
  amountPaise: string;
  currency: string;
  status: string;
  reason: string | null;
  expiresAt: string | null;
  captureTransactionId: string | null;
  capturedAt: string | null;
  releasedAt: string | null;
  expiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateHoldInput {
  actorUserId: string;
  actorRole: UserRole;
  walletId?: string;
  destinationWalletCode?: string;
  amountPaise: string | number;
  reason?: string;
  expiresAt?: string;
  idempotencyKey: string;
  requestId?: string;
}

export interface CaptureHoldInput {
  actorUserId: string;
  actorRole: UserRole;
  holdId: string;
  destinationWalletCode?: string;
  description?: string;
  idempotencyKey?: string;
  requestId?: string;
}

export async function createHold(
  input: CreateHoldInput
): Promise<{ idempotentReplay: boolean; hold: HoldRecord }> {
  const amount = parsePositivePaise(input.amountPaise);
  const trimmedKey = input.idempotencyKey.trim();
  if (!trimmedKey || trimmedKey.length > 128) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "A valid idempotencyKey (1-128 chars) is required");
  }

  let parsedExpiresAt: Date | null = null;
  if (input.expiresAt) {
    parsedExpiresAt = new Date(input.expiresAt);
    if (Number.isNaN(parsedExpiresAt.getTime())) {
      throw new AppError(400, "INVALID_EXPIRES_AT", "expiresAt must be a valid ISO-8601 timestamp");
    }
    if (parsedExpiresAt.getTime() <= Date.now()) {
      throw new AppError(400, "INVALID_EXPIRES_AT", "expiresAt must be in the future");
    }
  }

  const normalizedReason = input.reason?.trim() ? input.reason.trim() : null;
  const normalizedDestCode = input.destinationWalletCode?.trim()
    ? input.destinationWalletCode.trim().toUpperCase()
    : null;

  return withTransaction(async (client) => {
    if (input.actorRole !== "customer" && input.actorRole !== "finance_admin") {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to place holds");
    }
    const isStaff = input.actorRole === "finance_admin";
    const walletQuery =
      isStaff && input.walletId
        ? await client.query<{
            id: string;
            user_id: string;
            account_id: string;
            wallet_code: string;
            status: string;
          }>(
            `SELECT id, user_id, account_id, wallet_code, status FROM fincore.wallets WHERE id = $1`,
            [input.walletId]
          )
        : await client.query<{
            id: string;
            user_id: string;
            account_id: string;
            wallet_code: string;
            status: string;
          }>(
            `SELECT id, user_id, account_id, wallet_code, status FROM fincore.wallets WHERE user_id = $1`,
            [input.actorUserId]
          );

    const wallet = walletQuery.rows[0];
    if (!wallet) {
      throw new AppError(404, "WALLET_NOT_FOUND", "Target wallet not found");
    }
    if (input.walletId && input.walletId !== wallet.id && !isStaff) {
      throw new AppError(403, "FORBIDDEN", "Customers can only place holds on their own wallet");
    }
    if (wallet.status !== "active") {
      throw new AppError(400, "WALLET_INACTIVE", "Cannot place hold on an inactive wallet");
    }

    let destinationWallet: { id: string; wallet_code: string; status: string } | null = null;
    if (normalizedDestCode) {
      const destRes = await client.query<{ id: string; wallet_code: string; status: string }>(
        `SELECT id, wallet_code, status FROM fincore.wallets WHERE UPPER(wallet_code) = $1`,
        [normalizedDestCode]
      );
      destinationWallet = destRes.rows[0] ?? null;
      if (!destinationWallet) {
        throw new AppError(404, "DESTINATION_WALLET_NOT_FOUND", "Destination wallet not found");
      }
      if (destinationWallet.id === wallet.id) {
        throw new AppError(400, "SELF_HOLD_DESTINATION", "Destination wallet cannot match source wallet");
      }
    }

    const fingerprint = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          walletId: wallet.id,
          destinationWalletId: destinationWallet?.id ?? null,
          amountPaise: amount.toString(),
          reason: normalizedReason,
        })
      )
      .digest("hex");

    const existingIdem = await client.query<{
      id: string;
      hold_reference: string;
      account_id: string;
      wallet_id: string;
      destination_wallet_id: string | null;
      amount_paise: string;
      currency: string;
      status: string;
      reason: string | null;
      expires_at: string | null;
      capture_transaction_id: string | null;
      captured_at: string | null;
      released_at: string | null;
      expired_at: string | null;
      request_fingerprint: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, hold_reference, account_id, wallet_id, destination_wallet_id, amount_paise::text,
              currency, status, reason, expires_at, capture_transaction_id, captured_at,
              released_at, expired_at, request_fingerprint, created_at, updated_at
       FROM fincore.holds
       WHERE initiated_by_user_id = $1 AND idempotency_key = $2`,
      [input.actorUserId, trimmedKey]
    );

    if (existingIdem.rows[0]) {
      const existing = existingIdem.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key already used for a different hold request"
        );
      }

      return {
        idempotentReplay: true,
        hold: {
          id: existing.id,
          holdReference: existing.hold_reference,
          accountId: existing.account_id,
          walletId: existing.wallet_id,
          walletCode: wallet.wallet_code,
          destinationWalletId: existing.destination_wallet_id,
          destinationWalletCode: destinationWallet?.wallet_code ?? null,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          status: existing.status,
          reason: existing.reason,
          expiresAt: existing.expires_at,
          captureTransactionId: existing.capture_transaction_id,
          capturedAt: existing.captured_at,
          releasedAt: existing.released_at,
          expiredAt: existing.expired_at,
          createdAt: existing.created_at,
          updatedAt: existing.updated_at,
        },
      };
    }

    const lockRes = await client.query<{
      id: string;
      balance_paise: string;
      held_balance_paise: string;
    }>(
      `SELECT id, balance_paise::text, held_balance_paise::text
       FROM fincore.accounts
       WHERE id = $1
       FOR UPDATE`,
      [wallet.account_id]
    );

    const account = lockRes.rows[0];
    if (!account) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Ledger account missing");
    }

    const available = BigInt(account.balance_paise) - BigInt(account.held_balance_paise);
    if (available < amount) {
      throw new AppError(
        400,
        "INSUFFICIENT_FUNDS",
        "Insufficient available simulated balance to place hold"
      );
    }

    const holdReference = `HLD-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const insertRes = await client.query<{
      id: string;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO fincore.holds (
         hold_reference, account_id, wallet_id, destination_wallet_id,
         initiated_by_user_id, amount_paise, currency, status, reason,
         expires_at, idempotency_key, request_fingerprint
       )
       VALUES ($1, $2, $3, $4, $5, $6::bigint, 'INR', 'active', $7, $8, $9, $10)
       RETURNING id, created_at, updated_at`,
      [
        holdReference,
        wallet.account_id,
        wallet.id,
        destinationWallet?.id ?? null,
        input.actorUserId,
        amount.toString(),
        normalizedReason,
        parsedExpiresAt ? parsedExpiresAt.toISOString() : null,
        trimmedKey,
        fingerprint,
      ]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET held_balance_paise = held_balance_paise + $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [wallet.account_id, amount.toString()]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'HOLD_CREATED', 'hold', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        insertRes.rows[0].id,
        JSON.stringify({
          holdReference,
          walletCode: wallet.wallet_code,
          amountPaise: amount.toString(),
          expiresAt: parsedExpiresAt ? parsedExpiresAt.toISOString() : null,
        }),
        input.requestId ?? null,
      ]
    );

    return {
      idempotentReplay: false,
      hold: {
        id: insertRes.rows[0].id,
        holdReference,
        accountId: wallet.account_id,
        walletId: wallet.id,
        walletCode: wallet.wallet_code,
        destinationWalletId: destinationWallet?.id ?? null,
        destinationWalletCode: destinationWallet?.wallet_code ?? null,
        amountPaise: amount.toString(),
        currency: "INR",
        status: "active",
        reason: normalizedReason,
        expiresAt: parsedExpiresAt ? parsedExpiresAt.toISOString() : null,
        captureTransactionId: null,
        capturedAt: null,
        releasedAt: null,
        expiredAt: null,
        createdAt: insertRes.rows[0].created_at,
        updatedAt: insertRes.rows[0].updated_at,
      },
    };
  });
}

async function terminateHoldWithoutTransfer(params: {
  actorUserId: string;
  actorRole: UserRole;
  holdId: string;
  targetStatus: "released" | "expired";
  requirePastExpiry?: boolean;
  reason?: string;
  requestId?: string;
}): Promise<HoldRecord> {
  return withTransaction(async (client) => {
    const holdRes = await client.query<{
      id: string;
      hold_reference: string;
      account_id: string;
      wallet_id: string;
      wallet_user_id: string;
      initiated_by_user_id: string;
      wallet_code: string;
      destination_wallet_id: string | null;
      amount_paise: string;
      currency: string;
      status: string;
      reason: string | null;
      expires_at: string | null;
      created_at: string;
    }>(
      `SELECT h.id, h.hold_reference, h.account_id, h.wallet_id, w.user_id AS wallet_user_id,
              h.initiated_by_user_id, w.wallet_code, h.destination_wallet_id, h.amount_paise::text,
              h.currency, h.status, h.reason, h.expires_at, h.created_at
       FROM fincore.holds h
       JOIN fincore.wallets w ON w.id = h.wallet_id
       WHERE h.id = $1
       FOR UPDATE OF h`,
      [params.holdId]
    );

    const hold = holdRes.rows[0];
    if (!hold) {
      throw new AppError(404, "HOLD_NOT_FOUND", "Hold not found");
    }

    const isStaff = params.actorRole === "finance_admin";
    if (!isStaff && (params.actorRole !== "customer" || hold.wallet_user_id !== params.actorUserId)) {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to modify this hold");
    }
    if (!isStaff && hold.initiated_by_user_id !== params.actorUserId) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Administrative holds can only be released or modified by Finance Administrators"
      );
    }
    if (params.requirePastExpiry && !isStaff) {
      throw new AppError(403, "FORBIDDEN", "Only Finance Administrators can manually expire holds");
    }

    if (hold.status !== "active") {
      throw new AppError(
        409,
        "INVALID_HOLD_STATE",
        `Cannot ${params.targetStatus === "released" ? "release" : "expire"} hold in '${hold.status}' state`
      );
    }

    if (params.requirePastExpiry && hold.expires_at && new Date(hold.expires_at).getTime() > Date.now() && !isStaff) {
      throw new AppError(400, "HOLD_NOT_YET_EXPIRED", "Hold has not reached its expiration timestamp");
    }

    await client.query(
      `SELECT id FROM fincore.accounts WHERE id = $1 FOR UPDATE`,
      [hold.account_id]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET held_balance_paise = held_balance_paise - $2::bigint, updated_at = NOW()
       WHERE id = $1`,
      [hold.account_id, hold.amount_paise]
    );

    const tsColumn = params.targetStatus === "released" ? "released_at" : "expired_at";
    const updateRes = await client.query<{
      updated_at: string;
      released_at: string | null;
      expired_at: string | null;
    }>(
      `UPDATE fincore.holds
       SET status = $2, ${tsColumn} = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING updated_at, released_at, expired_at`,
      [hold.id, params.targetStatus]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, $2, 'hold', $3, $4::jsonb, $5)`,
      [
        params.actorUserId,
        params.targetStatus === "released" ? "HOLD_RELEASED" : "HOLD_EXPIRED",
        hold.id,
        JSON.stringify({
          holdReference: hold.hold_reference,
          amountPaise: hold.amount_paise,
          reason: params.reason ?? null,
        }),
        params.requestId ?? null,
      ]
    );

    return {
      id: hold.id,
      holdReference: hold.hold_reference,
      accountId: hold.account_id,
      walletId: hold.wallet_id,
      walletCode: hold.wallet_code,
      destinationWalletId: hold.destination_wallet_id,
      destinationWalletCode: null,
      amountPaise: hold.amount_paise,
      currency: hold.currency,
      status: params.targetStatus,
      reason: hold.reason,
      expiresAt: hold.expires_at,
      captureTransactionId: null,
      capturedAt: null,
      releasedAt: updateRes.rows[0].released_at,
      expiredAt: updateRes.rows[0].expired_at,
      createdAt: hold.created_at,
      updatedAt: updateRes.rows[0].updated_at,
    };
  });
}

export async function releaseHold(params: {
  actorUserId: string;
  actorRole: UserRole;
  holdId: string;
  reason?: string;
  requestId?: string;
}): Promise<HoldRecord> {
  return terminateHoldWithoutTransfer({ ...params, targetStatus: "released" });
}

export async function expireHold(params: {
  actorUserId: string;
  actorRole: UserRole;
  holdId: string;
  reason?: string;
  requestId?: string;
}): Promise<HoldRecord> {
  return terminateHoldWithoutTransfer({
    ...params,
    targetStatus: "expired",
    requirePastExpiry: true,
  });
}

export async function captureHold(input: CaptureHoldInput): Promise<{
  hold: HoldRecord;
  transaction: { id: string; reference: string; amountPaise: string };
}> {
  return withTransaction(async (client) => {
    const holdRes = await client.query<{
      id: string;
      hold_reference: string;
      account_id: string;
      wallet_id: string;
      wallet_user_id: string;
      wallet_code: string;
      wallet_status: string;
      destination_wallet_id: string | null;
      amount_paise: string;
      currency: string;
      status: string;
      reason: string | null;
      expires_at: string | null;
      created_at: string;
    }>(
      `SELECT h.id, h.hold_reference, h.account_id, h.wallet_id, w.user_id AS wallet_user_id,
              w.wallet_code, w.status AS wallet_status, h.destination_wallet_id,
              h.amount_paise::text, h.currency, h.status, h.reason, h.expires_at, h.created_at
       FROM fincore.holds h
       JOIN fincore.wallets w ON w.id = h.wallet_id
       WHERE h.id = $1
       FOR UPDATE OF h`,
      [input.holdId]
    );

    const hold = holdRes.rows[0];
    if (!hold) {
      throw new AppError(404, "HOLD_NOT_FOUND", "Hold not found");
    }

    const isStaff = input.actorRole === "finance_admin";
    if (!isStaff) {
      throw new AppError(403, "FORBIDDEN", "Only Finance Administrators can capture holds");
    }

    if (hold.status !== "active") {
      throw new AppError(
        409,
        "INVALID_HOLD_STATE",
        `Cannot capture hold in '${hold.status}' state`
      );
    }

    if (hold.expires_at && new Date(hold.expires_at).getTime() <= Date.now()) {
      throw new AppError(409, "HOLD_EXPIRED", "Hold has expired and must be expired/released rather than captured");
    }

    if (hold.wallet_status !== "active") {
      throw new AppError(400, "WALLET_INACTIVE", "Source wallet is not active");
    }

    const destCode = input.destinationWalletCode?.trim().toUpperCase();
    const destWalletRes = destCode
      ? await client.query<{ id: string; account_id: string; wallet_code: string; status: string }>(
          `SELECT id, account_id, wallet_code, status FROM fincore.wallets WHERE UPPER(wallet_code) = $1`,
          [destCode]
        )
      : hold.destination_wallet_id
        ? await client.query<{ id: string; account_id: string; wallet_code: string; status: string }>(
            `SELECT id, account_id, wallet_code, status FROM fincore.wallets WHERE id = $1`,
            [hold.destination_wallet_id]
          )
        : null;

    const destinationWallet = destWalletRes?.rows[0];
    if (!destinationWallet) {
      throw new AppError(400, "DESTINATION_REQUIRED", "Provide a valid destinationWalletCode to capture hold");
    }
    if (destinationWallet.id === hold.wallet_id) {
      throw new AppError(400, "SELF_TRANSFER_NOT_ALLOWED", "Cannot capture hold back to source wallet");
    }
    if (destinationWallet.status !== "active") {
      throw new AppError(400, "RECIPIENT_WALLET_INACTIVE", "Destination wallet is not active");
    }

    const lockOrder = [hold.account_id, destinationWallet.account_id].sort();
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

    const sourceAccount = lockedAccounts.rows.find((row) => row.id === hold.account_id);
    if (!sourceAccount) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Source account missing");
    }
    const holdAmount = BigInt(hold.amount_paise);
    if (BigInt(sourceAccount.balance_paise) < holdAmount || BigInt(sourceAccount.held_balance_paise) < holdAmount) {
      throw new AppError(500, "ACCOUNT_STATE_ERROR", "Source account hold state inconsistent");
    }

    const txRef = `TXN-HLD-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const description =
      input.description?.trim() || `Simulated hold capture for ${hold.hold_reference}`;

    const txRes = await client.query<{ id: string }>(
      `INSERT INTO fincore.transactions (
         reference, transaction_type, status, initiated_by_user_id,
         source_wallet_id, destination_wallet_id, amount_paise, currency, description
       )
       VALUES ($1, 'transfer', 'completed', $2, $3, $4, $5::bigint, 'INR', $6)
       RETURNING id`,
      [txRef, input.actorUserId, hold.wallet_id, destinationWallet.id, holdAmount.toString(), description]
    );
    const transactionId = txRes.rows[0].id;

    await client.query(
      `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
       VALUES
         ($1, $2, 'debit', $4::bigint, 'INR'),
         ($1, $3, 'credit', $4::bigint, 'INR')`,
      [transactionId, hold.account_id, destinationWallet.account_id, holdAmount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise - $2::bigint,
           held_balance_paise = held_balance_paise - $2::bigint,
           updated_at = NOW()
       WHERE id = $1`,
      [hold.account_id, holdAmount.toString()]
    );

    await client.query(
      `UPDATE fincore.accounts
       SET balance_paise = balance_paise + $2::bigint,
           updated_at = NOW()
       WHERE id = $1`,
      [destinationWallet.account_id, holdAmount.toString()]
    );

    const holdUpdateRes = await client.query<{ updated_at: string; captured_at: string }>(
      `UPDATE fincore.holds
       SET status = 'captured',
           destination_wallet_id = $2,
           capture_transaction_id = $3,
           captured_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING updated_at, captured_at`,
      [hold.id, destinationWallet.id, transactionId]
    );

    await client.query(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
       VALUES ($1, 'HOLD_CAPTURED', 'hold', $2, $3::jsonb, $4)`,
      [
        input.actorUserId,
        hold.id,
        JSON.stringify({
          holdReference: hold.hold_reference,
          transactionId,
          transactionReference: txRef,
          destinationWalletCode: destinationWallet.wallet_code,
          amountPaise: holdAmount.toString(),
        }),
        input.requestId ?? null,
      ]
    );

    return {
      hold: {
        id: hold.id,
        holdReference: hold.hold_reference,
        accountId: hold.account_id,
        walletId: hold.wallet_id,
        walletCode: hold.wallet_code,
        destinationWalletId: destinationWallet.id,
        destinationWalletCode: destinationWallet.wallet_code,
        amountPaise: hold.amount_paise,
        currency: hold.currency,
        status: "captured",
        reason: hold.reason,
        expiresAt: hold.expires_at,
        captureTransactionId: transactionId,
        capturedAt: holdUpdateRes.rows[0].captured_at,
        releasedAt: null,
        expiredAt: null,
        createdAt: hold.created_at,
        updatedAt: holdUpdateRes.rows[0].updated_at,
      },
      transaction: {
        id: transactionId,
        reference: txRef,
        amountPaise: holdAmount.toString(),
      },
    };
  });
}
