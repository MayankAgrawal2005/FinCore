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
import { executeRefund } from "./refunds.service.js";

const createRefundSchema = z
  .object({
    originalTransactionId: z.string().uuid(),
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
    reason: z.string().trim().min(5).max(300),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();

const listRefundsQuerySchema = z.object({
  originalTransactionId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const uuidParamSchema = z.string().uuid();

export function createRefundsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post("/", requireRoles("finance_admin"), async (req, res, next) => {
    try {
      const parsed = createRefundSchema.parse(req.body);

      const rawReauthToken = req.header("x-reauth-token");
      if (req.user!.mfaEnabled || rawReauthToken) {
        if (!rawReauthToken) {
          throw new AppError(403, "REAUTH_REQUIRED", "Sensitive-action reauthentication required for refund");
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
      const result = await executeRefund({
        actorUserId: req.user!.userId,
        originalTransactionId: parsed.originalTransactionId,
        amountPaise: parsed.amountPaise,
        reason: parsed.reason,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      if (!result.idempotentReplay) {
        void notifyCustomerByTransactionId({
          transactionId: parsed.originalTransactionId,
          eventType: "REFUND_COMPLETED",
          idempotencyKey: `notif-refund-${result.refund.id}`,
          subject: `FinCore Simulated Refund Processed (${result.refund.refundReference})`,
          message: `Refund ${result.refund.refundReference} for ${result.refund.amountPaise} paise was processed: ${result.refund.reason}.`,
        });
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        idempotentReplay: result.idempotentReplay,
        refund: result.refund,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/", requireRoles("customer", "operations_analyst", "finance_admin"), async (req, res, next) => {
    try {
      const query = listRefundsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const values: unknown[] = [];
      const conditions: string[] = [];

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
        conditions.push(
          `(orig.source_wallet_id = $${values.length} OR orig.destination_wallet_id = $${values.length})`
        );
      }

      if (query.originalTransactionId) {
        values.push(query.originalTransactionId);
        conditions.push(`r.original_transaction_id = $${values.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM fincore.refunds r
         JOIN fincore.transactions orig ON orig.id = r.original_transaction_id
         ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const rowsRes = await pool.query<{
        id: string;
        refund_reference: string;
        original_transaction_id: string;
        original_tx_reference: string;
        refund_transaction_id: string;
        refund_tx_reference: string;
        amount_paise: string;
        currency: string;
        reason: string;
        status: string;
        created_at: string;
      }>(
        `SELECT r.id, r.refund_reference, r.original_transaction_id, orig.reference AS original_tx_reference,
                r.refund_transaction_id, ref_tx.reference AS refund_tx_reference,
                r.amount_paise::text, r.currency, r.reason, r.status, r.created_at
         FROM fincore.refunds r
         JOIN fincore.transactions orig ON orig.id = r.original_transaction_id
         JOIN fincore.transactions ref_tx ON ref_tx.id = r.refund_transaction_id
         ${whereClause}
         ORDER BY r.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.limit, offset]
      );

      res.status(200).json({
        simulatedPlatform: true,
        refunds: rowsRes.rows.map((row) => ({
          id: row.id,
          refundReference: row.refund_reference,
          originalTransactionId: row.original_transaction_id,
          originalTransactionReference: row.original_tx_reference,
          refundTransactionId: row.refund_transaction_id,
          refundTransactionReference: row.refund_tx_reference,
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
        refund_reference: string;
        original_transaction_id: string;
        original_tx_reference: string;
        refund_transaction_id: string;
        refund_tx_reference: string;
        source_wallet_id: string | null;
        destination_wallet_id: string;
        amount_paise: string;
        currency: string;
        reason: string;
        status: string;
        created_at: string;
      }>(
        `SELECT r.id, r.refund_reference, r.original_transaction_id, orig.reference AS original_tx_reference,
                r.refund_transaction_id, ref_tx.reference AS refund_tx_reference,
                orig.source_wallet_id, orig.destination_wallet_id,
                r.amount_paise::text, r.currency, r.reason, r.status, r.created_at
         FROM fincore.refunds r
         JOIN fincore.transactions orig ON orig.id = r.original_transaction_id
         JOIN fincore.transactions ref_tx ON ref_tx.id = r.refund_transaction_id
         WHERE r.id = $1`,
        [id]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, "REFUND_NOT_FOUND", "Refund not found");
      }

      if (!isStaff) {
        const walletRes = await pool.query<{ id: string }>(
          `SELECT id FROM fincore.wallets WHERE user_id = $1`,
          [req.user!.userId]
        );
        const myWalletId = walletRes.rows[0]?.id;
        if (!myWalletId || (row.source_wallet_id !== myWalletId && row.destination_wallet_id !== myWalletId)) {
          throw new AppError(404, "REFUND_NOT_FOUND", "Refund not found");
        }
      }

      res.status(200).json({
        simulatedPlatform: true,
        refund: {
          id: row.id,
          refundReference: row.refund_reference,
          originalTransactionId: row.original_transaction_id,
          originalTransactionReference: row.original_tx_reference,
          refundTransactionId: row.refund_transaction_id,
          refundTransactionReference: row.refund_tx_reference,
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
