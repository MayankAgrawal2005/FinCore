import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, requireCsrf } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const createBeneficiarySchema = z
  .object({
    walletCode: z.string().trim().min(4).max(40),
    nickname: z.string().trim().min(2).max(80),
  })
  .strict();

const uuidParamSchema = z.string().uuid();

export function createBeneficiariesRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.get("/", async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const result = await pool.query<{
        id: string;
        nickname: string;
        wallet_id: string;
        wallet_code: string;
        wallet_status: string;
        recipient_name: string;
        created_at: string;
      }>(
        `SELECT b.id, b.nickname, w.id AS wallet_id, w.wallet_code, w.status AS wallet_status,
                cp.full_name AS recipient_name, b.created_at
         FROM fincore.beneficiaries b
         JOIN fincore.wallets w ON w.id = b.recipient_wallet_id
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         WHERE b.owner_user_id = $1
         ORDER BY b.created_at DESC`,
        [req.user!.userId]
      );

      res.status(200).json({
        beneficiaries: result.rows.map((row) => ({
          id: row.id,
          nickname: row.nickname,
          recipientWalletId: row.wallet_id,
          walletCode: row.wallet_code,
          walletStatus: row.wallet_status,
          recipientName: row.recipient_name,
          createdAt: row.created_at,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const result = await pool.query<{
        id: string;
        nickname: string;
        wallet_id: string;
        wallet_code: string;
        wallet_status: string;
        recipient_name: string;
        created_at: string;
      }>(
        `SELECT b.id, b.nickname, w.id AS wallet_id, w.wallet_code, w.status AS wallet_status,
                cp.full_name AS recipient_name, b.created_at
         FROM fincore.beneficiaries b
         JOIN fincore.wallets w ON w.id = b.recipient_wallet_id
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         WHERE b.id = $1 AND b.owner_user_id = $2`,
        [id, req.user!.userId]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, "BENEFICIARY_NOT_FOUND", "Beneficiary not found");
      }

      res.status(200).json({
        beneficiary: {
          id: row.id,
          nickname: row.nickname,
          recipientWalletId: row.wallet_id,
          walletCode: row.wallet_code,
          walletStatus: row.wallet_status,
          recipientName: row.recipient_name,
          createdAt: row.created_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const parsed = createBeneficiarySchema.parse(req.body);
      const normalizedWalletCode = parsed.walletCode.toUpperCase();

      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const targetWalletRes = await pool.query<{
        id: string;
        user_id: string;
        wallet_code: string;
        status: string;
        full_name: string;
      }>(
        `SELECT w.id, w.user_id, w.wallet_code, w.status, cp.full_name
         FROM fincore.wallets w
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         WHERE UPPER(w.wallet_code) = $1`,
        [normalizedWalletCode]
      );

      const targetWallet = targetWalletRes.rows[0];
      if (!targetWallet) {
        throw new AppError(404, "BENEFICIARY_WALLET_NOT_FOUND", "No customer wallet found for that wallet code");
      }

      if (targetWallet.status !== "active") {
        throw new AppError(400, "BENEFICIARY_WALLET_INACTIVE", "Recipient wallet is not active");
      }

      if (targetWallet.user_id === req.user!.userId) {
        throw new AppError(400, "SELF_BENEFICIARY_NOT_ALLOWED", "You cannot add your own wallet as a beneficiary");
      }

      const existing = await pool.query<{ id: string }>(
        `SELECT id FROM fincore.beneficiaries WHERE owner_user_id = $1 AND recipient_wallet_id = $2`,
        [req.user!.userId, targetWallet.id]
      );
      if (existing.rows[0]) {
        throw new AppError(409, "DUPLICATE_BENEFICIARY", "This wallet is already saved in your beneficiaries");
      }

      const inserted = await pool.query<{ id: string; created_at: string }>(
        `INSERT INTO fincore.beneficiaries (owner_user_id, recipient_wallet_id, nickname)
         VALUES ($1, $2, $3)
         RETURNING id, created_at`,
        [req.user!.userId, targetWallet.id, parsed.nickname]
      );

      res.status(201).json({
        beneficiary: {
          id: inserted.rows[0].id,
          nickname: parsed.nickname,
          recipientWalletId: targetWallet.id,
          walletCode: targetWallet.wallet_code,
          walletStatus: targetWallet.status,
          recipientName: targetWallet.full_name,
          createdAt: inserted.rows[0].created_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const deleted = await pool.query<{ id: string }>(
        `DELETE FROM fincore.beneficiaries
         WHERE id = $1 AND owner_user_id = $2
         RETURNING id`,
        [id, req.user!.userId]
      );

      if (!deleted.rows[0]) {
        throw new AppError(404, "BENEFICIARY_NOT_FOUND", "Beneficiary not found");
      }

      res.status(200).json({ deletedId: deleted.rows[0].id });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
