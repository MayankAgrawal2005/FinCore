import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { captureHold, createHold, expireHold, releaseHold } from "./holds.service.js";

const createHoldSchema = z
  .object({
    walletId: z.string().uuid().optional(),
    destinationWalletCode: z.string().trim().max(32).optional(),
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
    reason: z.string().trim().max(240).optional(),
    expiresAt: z.string().trim().optional(),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();

const releaseOrExpireSchema = z
  .object({
    reason: z.string().trim().max(240).optional(),
  })
  .strict()
  .optional();

const captureHoldSchema = z
  .object({
    destinationWalletCode: z.string().trim().min(3).max(32).optional(),
    description: z.string().trim().max(240).optional(),
  })
  .strict()
  .optional();

const listHoldsQuerySchema = z.object({
  status: z.enum(["active", "captured", "released", "expired"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const uuidParamSchema = z.string().uuid();

export function createHoldsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post("/", requireRoles("customer", "finance_admin"), async (req, res, next) => {
    try {
      const parsed = createHoldSchema.parse(req.body);
      const result = await createHold({
        actorUserId: req.user!.userId,
        actorRole: req.user!.role,
        walletId: parsed.walletId,
        destinationWalletCode: parsed.destinationWalletCode,
        amountPaise: parsed.amountPaise,
        reason: parsed.reason,
        expiresAt: parsed.expiresAt,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        idempotentReplay: result.idempotentReplay,
        hold: result.hold,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/", requireRoles("customer", "operations_analyst", "finance_admin"), async (req, res, next) => {
    try {
      const query = listHoldsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = req.user!.role === "operations_analyst" || req.user!.role === "finance_admin";
      const values: unknown[] = [];
      const conditions: string[] = [];

      if (!isStaff) {
        values.push(req.user!.userId);
        conditions.push(`w.user_id = $${values.length}`);
      }
      if (query.status) {
        values.push(query.status);
        conditions.push(`h.status = $${values.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM fincore.holds h
         JOIN fincore.wallets w ON w.id = h.wallet_id
         ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const rowsRes = await pool.query<{
        id: string;
        hold_reference: string;
        account_id: string;
        wallet_id: string;
        wallet_code: string;
        destination_wallet_id: string | null;
        destination_wallet_code: string | null;
        amount_paise: string;
        currency: string;
        status: string;
        reason: string | null;
        expires_at: string | null;
        capture_transaction_id: string | null;
        captured_at: string | null;
        released_at: string | null;
        expired_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT h.id, h.hold_reference, h.account_id, h.wallet_id, w.wallet_code,
                h.destination_wallet_id, dst_w.wallet_code AS destination_wallet_code,
                h.amount_paise::text, h.currency, h.status, h.reason,
                h.expires_at, h.capture_transaction_id, h.captured_at, h.released_at, h.expired_at,
                h.created_at, h.updated_at
         FROM fincore.holds h
         JOIN fincore.wallets w ON w.id = h.wallet_id
         LEFT JOIN fincore.wallets dst_w ON dst_w.id = h.destination_wallet_id
         ${whereClause}
         ORDER BY h.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.limit, offset]
      );

      res.status(200).json({
        simulatedPlatform: true,
        holds: rowsRes.rows.map((row) => ({
          id: row.id,
          holdReference: row.hold_reference,
          accountId: row.account_id,
          walletId: row.wallet_id,
          walletCode: row.wallet_code,
          destinationWalletId: row.destination_wallet_id,
          destinationWalletCode: row.destination_wallet_code,
          amountPaise: row.amount_paise,
          currency: row.currency,
          status: row.status,
          reason: row.reason,
          expiresAt: row.expires_at,
          captureTransactionId: row.capture_transaction_id,
          capturedAt: row.captured_at,
          releasedAt: row.released_at,
          expiredAt: row.expired_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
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

      const result = await pool.query<{
        id: string;
        hold_reference: string;
        account_id: string;
        wallet_id: string;
        wallet_user_id: string;
        wallet_code: string;
        destination_wallet_id: string | null;
        destination_wallet_code: string | null;
        amount_paise: string;
        currency: string;
        status: string;
        reason: string | null;
        expires_at: string | null;
        capture_transaction_id: string | null;
        captured_at: string | null;
        released_at: string | null;
        expired_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT h.id, h.hold_reference, h.account_id, h.wallet_id, w.user_id AS wallet_user_id,
                w.wallet_code, h.destination_wallet_id, dst_w.wallet_code AS destination_wallet_code,
                h.amount_paise::text, h.currency, h.status,
                h.reason, h.expires_at, h.capture_transaction_id, h.captured_at, h.released_at,
                h.expired_at, h.created_at, h.updated_at
         FROM fincore.holds h
         JOIN fincore.wallets w ON w.id = h.wallet_id
         LEFT JOIN fincore.wallets dst_w ON dst_w.id = h.destination_wallet_id
         WHERE h.id = $1`,
        [id]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, "HOLD_NOT_FOUND", "Hold not found");
      }
      const isStaffReader = req.user!.role === "operations_analyst" || req.user!.role === "finance_admin";
      if (!isStaffReader && row.wallet_user_id !== req.user!.userId) {
        throw new AppError(403, "FORBIDDEN", "You do not have permission to view this hold");
      }

      res.status(200).json({
        simulatedPlatform: true,
        hold: {
          id: row.id,
          holdReference: row.hold_reference,
          accountId: row.account_id,
          walletId: row.wallet_id,
          walletCode: row.wallet_code,
          destinationWalletId: row.destination_wallet_id,
          destinationWalletCode: row.destination_wallet_code,
          amountPaise: row.amount_paise,
          currency: row.currency,
          status: row.status,
          reason: row.reason,
          expiresAt: row.expires_at,
          captureTransactionId: row.capture_transaction_id,
          capturedAt: row.captured_at,
          releasedAt: row.released_at,
          expiredAt: row.expired_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/release", requireRoles("customer", "finance_admin"), async (req, res, next) => {
    try {
      const holdId = uuidParamSchema.parse(req.params.id);
      const parsed = releaseOrExpireSchema.parse(req.body);
      const hold = await releaseHold({
        actorUserId: req.user!.userId,
        actorRole: req.user!.role,
        holdId,
        reason: parsed?.reason,
        requestId: req.requestId,
      });

      res.status(200).json({ simulatedPlatform: true, hold });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/expire", requireRoles("finance_admin"), async (req, res, next) => {
    try {
      const holdId = uuidParamSchema.parse(req.params.id);
      const parsed = releaseOrExpireSchema.parse(req.body);
      const hold = await expireHold({
        actorUserId: req.user!.userId,
        actorRole: req.user!.role,
        holdId,
        reason: parsed?.reason,
        requestId: req.requestId,
      });

      res.status(200).json({ simulatedPlatform: true, hold });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/capture", requireRoles("finance_admin"), async (req, res, next) => {
    try {
      const holdId = uuidParamSchema.parse(req.params.id);
      const parsed = captureHoldSchema.parse(req.body);
      const result = await captureHold({
        actorUserId: req.user!.userId,
        actorRole: req.user!.role,
        holdId,
        destinationWalletCode: parsed?.destinationWalletCode,
        description: parsed?.description,
        requestId: req.requestId,
      });

      res.status(200).json({
        simulatedPlatform: true,
        hold: result.hold,
        transaction: result.transaction,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
