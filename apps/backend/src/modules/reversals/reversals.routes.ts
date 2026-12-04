import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import {
  requireAuth,
  requireCsrf,
  requireRoles,
  STAFF_ROLES,
  verifyAndConsumeSensitiveToken,
} from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { notifyCustomerByTransactionId } from "../notifications/notifications.service.js";
import { executeReversal } from "./reversals.service.js";

export const reverseTransactionSchema = z
  .object({
    reason: z.string().trim().min(5).max(300),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();

const listReversalsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const uuidParamSchema = z.string().uuid();

export function createTransactionReversalHandler() {
  return async (
    req: Parameters<ReturnType<typeof Router>["post"]>[1] extends (...args: infer A) => unknown
      ? A[0]
      : never,
    res: Parameters<ReturnType<typeof Router>["post"]>[1] extends (...args: infer A) => unknown
      ? A[1]
      : never,
    next: Parameters<ReturnType<typeof Router>["post"]>[1] extends (...args: infer A) => unknown
      ? A[2]
      : never
  ) => {
    try {
      const originalTransactionId = uuidParamSchema.parse(req.params.id);
      const parsed = reverseTransactionSchema.parse(req.body);

      const rawReauthToken = req.header("x-reauth-token");
      if (req.user!.mfaEnabled || rawReauthToken) {
        if (!rawReauthToken) {
          throw new AppError(403, "REAUTH_REQUIRED", "Sensitive-action reauthentication required for reversal");
        }
        const ok = await verifyAndConsumeSensitiveToken({
          userId: req.user!.userId,
          rawToken: rawReauthToken,
          allowedPurposes: ["sensitive_action", "transaction_confirm"],
        });
        if (!ok) {
          throw new AppError(403, "REAUTH_INVALID", "Invalid, expired, or already used reauthentication token");
        }
      }

      const result = await executeReversal({
        actorUserId: req.user!.userId,
        originalTransactionId,
        reason: parsed.reason,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      if (!result.idempotentReplay) {
        void notifyCustomerByTransactionId({
          transactionId: originalTransactionId,
          eventType: "REVERSAL_COMPLETED",
          idempotencyKey: `notif-reversal-${result.reversal.id}`,
          subject: `FinCore Simulated Reversal Completed (${result.reversal.reversalReference})`,
          message: `Transaction reversal ${result.reversal.reversalReference} for ${result.reversal.amountPaise} paise was executed: ${result.reversal.reason}.`,
        });
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        idempotentReplay: result.idempotentReplay,
        reversal: result.reversal,
      });
    } catch (error) {
      next(error);
    }
  };
}

export function createReversalsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.get("/", requireRoles("customer", "operations_analyst", "finance_admin"), async (req, res, next) => {
    try {
      const query = listReversalsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const values: unknown[] = [];
      let whereClause = "";

      if (!isStaff) {
        const walletRes = await pool.query<{ id: string }>(
          `SELECT id FROM fincore.wallets WHERE user_id = $1`,
          [req.user!.userId]
        );
        const myWallet = walletRes.rows[0];
        if (!myWallet) {
          throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found");
        }
        values.push(myWallet.id);
        whereClause = `WHERE (orig.source_wallet_id = $1 OR orig.destination_wallet_id = $1)`;
      }

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM fincore.reversals rev
         JOIN fincore.transactions orig ON orig.id = rev.original_transaction_id
         ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const rowsRes = await pool.query<{
        id: string;
        reversal_reference: string;
        original_transaction_id: string;
        original_tx_reference: string;
        reversal_transaction_id: string;
        reversal_tx_reference: string;
        amount_paise: string;
        currency: string;
        reason: string;
        status: string;
        created_at: string;
      }>(
        `SELECT rev.id, rev.reversal_reference, rev.original_transaction_id,
                orig.reference AS original_tx_reference,
                rev.reversal_transaction_id, rev_tx.reference AS reversal_tx_reference,
                rev.amount_paise::text, rev.currency, rev.reason, rev.status, rev.created_at
         FROM fincore.reversals rev
         JOIN fincore.transactions orig ON orig.id = rev.original_transaction_id
         JOIN fincore.transactions rev_tx ON rev_tx.id = rev.reversal_transaction_id
         ${whereClause}
         ORDER BY rev.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.limit, offset]
      );

      res.status(200).json({
        simulatedPlatform: true,
        reversals: rowsRes.rows.map((row) => ({
          id: row.id,
          reversalReference: row.reversal_reference,
          originalTransactionId: row.original_transaction_id,
          originalTransactionReference: row.original_tx_reference,
          reversalTransactionId: row.reversal_transaction_id,
          reversalTransactionReference: row.reversal_tx_reference,
          amountPaise: row.amount_paise,
          currency: row.currency,
          reason: row.reason,
          status: row.status,
          createdAt: row.created_at,
        })),
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", requireRoles("customer", "operations_analyst", "finance_admin"), async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const result = await pool.query<{
        id: string;
        reversal_reference: string;
        original_transaction_id: string;
        original_tx_reference: string;
        reversal_transaction_id: string;
        reversal_tx_reference: string;
        source_wallet_id: string | null;
        destination_wallet_id: string;
        amount_paise: string;
        currency: string;
        reason: string;
        status: string;
        created_at: string;
      }>(
        `SELECT rev.id, rev.reversal_reference, rev.original_transaction_id,
                orig.reference AS original_tx_reference,
                rev.reversal_transaction_id, rev_tx.reference AS reversal_tx_reference,
                orig.source_wallet_id, orig.destination_wallet_id,
                rev.amount_paise::text, rev.currency, rev.reason, rev.status, rev.created_at
         FROM fincore.reversals rev
         JOIN fincore.transactions orig ON orig.id = rev.original_transaction_id
         JOIN fincore.transactions rev_tx ON rev_tx.id = rev.reversal_transaction_id
         WHERE rev.id = $1`,
        [id]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, "REVERSAL_NOT_FOUND", "Reversal not found");
      }

      if (!isStaff) {
        const walletRes = await pool.query<{ id: string }>(
          `SELECT id FROM fincore.wallets WHERE user_id = $1`,
          [req.user!.userId]
        );
        const myWalletId = walletRes.rows[0]?.id;
        if (!myWalletId || (row.source_wallet_id !== myWalletId && row.destination_wallet_id !== myWalletId)) {
          throw new AppError(404, "REVERSAL_NOT_FOUND", "Reversal not found");
        }
      }

      res.status(200).json({
        simulatedPlatform: true,
        reversal: {
          id: row.id,
          reversalReference: row.reversal_reference,
          originalTransactionId: row.original_transaction_id,
          originalTransactionReference: row.original_tx_reference,
          reversalTransactionId: row.reversal_transaction_id,
          reversalTransactionReference: row.reversal_tx_reference,
          amountPaise: row.amount_paise,
          currency: row.currency,
          reason: row.reason,
          status: row.status,
          createdAt: row.created_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const reversalAuthMiddleware = [requireAuth, requireRoles("finance_admin"), requireCsrf] as const;
