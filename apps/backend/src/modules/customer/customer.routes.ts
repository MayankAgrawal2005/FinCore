import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, STAFF_ROLES } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const listWalletsQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(["active", "frozen", "closed"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const uuidParamSchema = z.string().uuid();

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

  router.get("/accounts/me", requireAuth, async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const result = await pool.query<{
        id: string;
        account_type: string;
        normal_balance: string;
        currency: string;
        balance_paise: string;
        held_balance_paise: string;
        wallet_id: string;
        wallet_code: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT a.id, a.account_type, a.normal_balance, a.currency, a.balance_paise::text,
                a.held_balance_paise::text, (a.balance_paise - a.held_balance_paise)::text AS available_paise,
                w.id AS wallet_id, w.wallet_code, a.created_at, a.updated_at
         FROM fincore.wallets w
         JOIN fincore.accounts a ON a.id = w.account_id
         WHERE w.user_id = $1`,
        [req.user!.userId]
      );

      const account = result.rows[0];
      if (!account) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Ledger account not found for authenticated user");
      }

      const availableBalancePaise = (
        BigInt(account.balance_paise) - BigInt(account.held_balance_paise)
      ).toString();

      res.status(200).json({
        simulatedPlatform: true,
        account: {
          id: account.id,
          accountType: account.account_type,
          normalBalance: account.normal_balance,
          currency: account.currency,
          balancePaise: account.balance_paise,
          heldBalancePaise: account.held_balance_paise,
          availableBalancePaise,
          walletId: account.wallet_id,
          walletCode: account.wallet_code,
          createdAt: account.created_at,
          updatedAt: account.updated_at,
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
        held_balance_paise: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT w.id, w.wallet_code, w.currency, w.status, a.balance_paise::text,
                a.held_balance_paise::text, w.created_at, w.updated_at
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
          heldBalancePaise: wallet.held_balance_paise,
          availableBalancePaise: (
            BigInt(wallet.balance_paise) - BigInt(wallet.held_balance_paise)
          ).toString(),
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

  router.get("/wallets", requireAuth, async (req, res, next) => {
    try {
      const query = listWalletsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const values: unknown[] = [];
      const conditions: string[] = [];

      if (!isStaff) {
        values.push(req.user!.userId);
        conditions.push(`w.user_id = $${values.length}`);
      }
      if (query.status) {
        values.push(query.status);
        conditions.push(`w.status = $${values.length}`);
      }
      if (query.search) {
        values.push(`%${query.search}%`);
        conditions.push(`(w.wallet_code ILIKE $${values.length} OR cp.full_name ILIKE $${values.length})`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM fincore.wallets w
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const listValues = [...values, query.limit, offset];
      const rowsRes = await pool.query<{
        id: string;
        wallet_code: string;
        currency: string;
        status: string;
        balance_paise: string;
        held_balance_paise: string;
        owner_name: string;
        created_at: string;
      }>(
        `SELECT w.id, w.wallet_code, w.currency, w.status, a.balance_paise::text,
                a.held_balance_paise::text, cp.full_name AS owner_name, w.created_at
         FROM fincore.wallets w
         JOIN fincore.accounts a ON a.id = w.account_id
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         ${whereClause}
         ORDER BY w.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        listValues
      );

      res.status(200).json({
        simulatedPlatform: true,
        wallets: rowsRes.rows.map((row) => ({
          id: row.id,
          walletCode: row.wallet_code,
          currency: row.currency,
          status: row.status,
          balancePaise: row.balance_paise,
          heldBalancePaise: row.held_balance_paise,
          availableBalancePaise: (BigInt(row.balance_paise) - BigInt(row.held_balance_paise)).toString(),
          ownerName: row.owner_name,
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

  router.get("/wallets/:id", requireAuth, async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const walletRes = await pool.query<{
        id: string;
        user_id: string;
        wallet_code: string;
        currency: string;
        status: string;
        balance_paise: string;
        held_balance_paise: string;
        owner_name: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT w.id, w.user_id, w.wallet_code, w.currency, w.status, a.balance_paise::text,
                a.held_balance_paise::text, cp.full_name AS owner_name, w.created_at, w.updated_at
         FROM fincore.wallets w
         JOIN fincore.accounts a ON a.id = w.account_id
         JOIN fincore.customer_profiles cp ON cp.user_id = w.user_id
         WHERE w.id = $1`,
        [id]
      );

      const wallet = walletRes.rows[0];
      if (!wallet) {
        throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      if (!isStaff && wallet.user_id !== req.user!.userId) {
        throw new AppError(403, "FORBIDDEN", "You do not have permission to access this wallet");
      }

      res.status(200).json({
        simulatedPlatform: true,
        wallet: {
          id: wallet.id,
          walletCode: wallet.wallet_code,
          currency: wallet.currency,
          status: wallet.status,
          balancePaise: wallet.balance_paise,
          heldBalancePaise: wallet.held_balance_paise,
          availableBalancePaise: (
            BigInt(wallet.balance_paise) - BigInt(wallet.held_balance_paise)
          ).toString(),
          ownerName: wallet.owner_name,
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
