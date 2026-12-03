import { Router } from "express";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

export function createCustomerRouter(): Router {
  const router = Router();

  router.get("/customer/profile", requireAuth, async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const result = await pool.query<{
        user_id: string;
        email: string;
        role: string;
        full_name: string;
        phone: string | null;
        kyc_status: string;
        created_at: string;
      }>(
        `SELECT u.id AS user_id, u.email, u.role, cp.full_name, cp.phone, cp.kyc_status, u.created_at
         FROM fincore.users u
         JOIN fincore.customer_profiles cp ON cp.user_id = u.id
         WHERE u.id = $1`,
        [req.user!.userId]
      );

      const profile = result.rows[0];
      if (!profile) {
        throw new AppError(404, "PROFILE_NOT_FOUND", "Customer profile not found");
      }

      res.status(200).json({
        profile: {
          userId: profile.user_id,
          email: profile.email,
          role: profile.role,
          fullName: profile.full_name,
          phone: profile.phone,
          kycStatus: profile.kyc_status,
          createdAt: profile.created_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/wallets/me", requireAuth, async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const walletRes = await pool.query<{
        id: string;
        wallet_code: string;
        currency: string;
        status: string;
        balance_paise: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT w.id, w.wallet_code, w.currency, w.status, a.balance_paise::text, w.created_at, w.updated_at
         FROM fincore.wallets w
         JOIN fincore.accounts a ON a.id = w.account_id
         WHERE w.user_id = $1`,
        [req.user!.userId]
      );

      const wallet = walletRes.rows[0];
      if (!wallet) {
        throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found for authenticated user");
      }

      const totalsRes = await pool.query<{
        incoming_paise: string;
        outgoing_paise: string;
        completed_count: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN destination_wallet_id = $1 AND status = 'completed' THEN amount_paise ELSE 0 END), 0)::text AS incoming_paise,
           COALESCE(SUM(CASE WHEN source_wallet_id = $1 AND status = 'completed' THEN amount_paise ELSE 0 END), 0)::text AS outgoing_paise,
           COUNT(*) FILTER (WHERE status = 'completed')::text AS completed_count
         FROM fincore.transactions
         WHERE source_wallet_id = $1 OR destination_wallet_id = $1`,
        [wallet.id]
      );

      const totals = totalsRes.rows[0];

      res.status(200).json({
        simulatedPlatform: true,
        wallet: {
          id: wallet.id,
          walletCode: wallet.wallet_code,
          currency: wallet.currency,
          status: wallet.status,
          balancePaise: wallet.balance_paise,
          incomingTotalPaise: totals?.incoming_paise ?? "0",
          outgoingTotalPaise: totals?.outgoing_paise ?? "0",
          completedTransactionsCount: Number(totals?.completed_count ?? "0"),
          createdAt: wallet.created_at,
          updatedAt: wallet.updated_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
