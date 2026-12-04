import { Router } from "express";
import { z } from "zod";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles, STAFF_ROLES } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const opsTransactionsQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(["pending", "completed", "failed"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const opsDisputesQuerySchema = z.object({
  status: z.enum(["open", "in_review", "resolved", "rejected"]).optional(),
});

const updateDisputeSchema = z
  .object({
    status: z.enum(["in_review", "resolved", "rejected"]),
    resolutionNote: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

const reportsQuerySchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const uuidParamSchema = z.string().uuid();

const VALID_DISPUTE_TRANSITIONS: Record<string, readonly string[]> = {
  open: ["in_review", "resolved", "rejected"],
  in_review: ["resolved", "rejected"],
  resolved: [],
  rejected: [],
};

export function createOperationsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRoles(...STAFF_ROLES), requireCsrf);

  router.get("/overview", async (_req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const [countsRes, recentRes] = await Promise.all([
        pool.query<{
          total_customers: string;
          total_wallets: string;
          total_transactions: string;
          completed_transactions: string;
          failed_transactions: string;
          total_volume_paise: string;
          open_disputes: string;
        }>(`
          SELECT
            (SELECT COUNT(*)::text FROM fincore.users WHERE role = 'customer') AS total_customers,
            (SELECT COUNT(*)::text FROM fincore.wallets) AS total_wallets,
            (SELECT COUNT(*)::text FROM fincore.transactions) AS total_transactions,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE status = 'completed') AS completed_transactions,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE status = 'failed') AS failed_transactions,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.transactions WHERE status = 'completed') AS total_volume_paise,
            (SELECT COUNT(*)::text FROM fincore.disputes WHERE status IN ('open', 'in_review')) AS open_disputes
        `),
        pool.query<{
          id: string;
          reference: string;
          transaction_type: string;
          status: string;
          amount_paise: string;
          source_wallet_code: string | null;
          destination_wallet_code: string;
          created_at: string;
        }>(`
          SELECT t.id, t.reference, t.transaction_type, t.status, t.amount_paise::text,
                 src_w.wallet_code AS source_wallet_code,
                 dst_w.wallet_code AS destination_wallet_code,
                 t.created_at
          FROM fincore.transactions t
          LEFT JOIN fincore.wallets src_w ON src_w.id = t.source_wallet_id
          JOIN fincore.wallets dst_w ON dst_w.id = t.destination_wallet_id
          ORDER BY t.created_at DESC
          LIMIT 8
        `),
      ]);

      const stats = countsRes.rows[0];
      res.status(200).json({
        simulatedPlatform: true,
        overview: {
          totalCustomers: Number(stats.total_customers),
          totalWallets: Number(stats.total_wallets),
          totalTransactions: Number(stats.total_transactions),
          completedTransactions: Number(stats.completed_transactions),
          failedTransactions: Number(stats.failed_transactions),
          totalVolumePaise: stats.total_volume_paise,
          openDisputes: Number(stats.open_disputes),
          recentActivity: recentRes.rows.map((row) => ({
            id: row.id,
            reference: row.reference,
            transactionType: row.transaction_type,
            status: row.status,
            amountPaise: row.amount_paise,
            sourceWalletCode: row.source_wallet_code,
            destinationWalletCode: row.destination_wallet_code,
            createdAt: row.created_at,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/transactions", async (req, res, next) => {
    try {
      const query = opsTransactionsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const values: unknown[] = [];
      const conditions: string[] = [];

      if (query.status) {
        values.push(query.status);
        conditions.push(`t.status = $${values.length}`);
      }
      if (query.search) {
        values.push(`%${query.search}%`);
        conditions.push(`t.reference ILIKE $${values.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM fincore.transactions t ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const listValues = [...values, query.limit, offset];
      const rowsRes = await pool.query<{
        id: string;
        reference: string;
        transaction_type: string;
        status: string;
        amount_paise: string;
        currency: string;
        description: string | null;
        failure_reason: string | null;
        source_wallet_code: string | null;
        source_owner_name: string | null;
        destination_wallet_code: string;
        destination_owner_name: string;
        refunded_paise: string;
        is_reversed: boolean;
        created_at: string;
      }>(
        `SELECT t.id, t.reference, t.transaction_type, t.status, t.amount_paise::text, t.currency,
                t.description, t.failure_reason,
                src_w.wallet_code AS source_wallet_code,
                src_cp.full_name AS source_owner_name,
                dst_w.wallet_code AS destination_wallet_code,
                dst_cp.full_name AS destination_owner_name,
                COALESCE((
                  SELECT SUM(r.amount_paise) FROM fincore.refunds r
                  WHERE r.original_transaction_id = t.id AND r.status = 'completed'
                ), 0)::text AS refunded_paise,
                EXISTS (
                  SELECT 1 FROM fincore.reversals rev WHERE rev.original_transaction_id = t.id
                ) AS is_reversed,
                t.created_at
         FROM fincore.transactions t
         LEFT JOIN fincore.wallets src_w ON src_w.id = t.source_wallet_id
         LEFT JOIN fincore.customer_profiles src_cp ON src_cp.user_id = src_w.user_id
         JOIN fincore.wallets dst_w ON dst_w.id = t.destination_wallet_id
         LEFT JOIN fincore.customer_profiles dst_cp ON dst_cp.user_id = dst_w.user_id
         ${whereClause}
         ORDER BY t.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        listValues
      );

      res.status(200).json({
        transactions: rowsRes.rows.map((row) => ({
          id: row.id,
          reference: row.reference,
          transactionType: row.transaction_type,
          status: row.status,
          amountPaise: row.amount_paise,
          currency: row.currency,
          description: row.description,
          failureReason: row.failure_reason,
          refundedPaise: row.refunded_paise,
          isReversed: row.is_reversed,
          sender: row.source_wallet_code
            ? { walletCode: row.source_wallet_code, name: row.source_owner_name ?? "Customer" }
            : { walletCode: "SYSTEM_SIMULATED_FUNDING", name: "FinCore Simulated Funding" },
          receiver: {
            walletCode: row.destination_wallet_code,
            name: row.destination_owner_name ?? "Customer",
          },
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

  router.get("/disputes", async (req, res, next) => {
    try {
      const query = opsDisputesQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const values: unknown[] = [];
      const whereClause = query.status ? `WHERE d.status = $1` : "";
      if (query.status) {
        values.push(query.status);
      }

      const result = await pool.query<{
        id: string;
        dispute_reference: string;
        transaction_id: string;
        transaction_reference: string;
        amount_paise: string;
        customer_name: string;
        reason: string;
        status: string;
        resolution_note: string | null;
        reviewed_by_name: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT d.id, d.dispute_reference, d.transaction_id, t.reference AS transaction_reference,
                t.amount_paise::text, cp.full_name AS customer_name, d.reason, d.status,
                d.resolution_note, rev_cp.full_name AS reviewed_by_name, d.created_at, d.updated_at
         FROM fincore.disputes d
         JOIN fincore.transactions t ON t.id = d.transaction_id
         JOIN fincore.customer_profiles cp ON cp.user_id = d.raised_by_user_id
         LEFT JOIN fincore.customer_profiles rev_cp ON rev_cp.user_id = d.reviewed_by_user_id
         ${whereClause}
         ORDER BY d.created_at DESC`,
        values
      );

      res.status(200).json({
        disputes: result.rows.map((row) => ({
          id: row.id,
          disputeReference: row.dispute_reference,
          transactionId: row.transaction_id,
          transactionReference: row.transaction_reference,
          amountPaise: row.amount_paise,
          customerName: row.customer_name,
          reason: row.reason,
          status: row.status,
          resolutionNote: row.resolution_note,
          reviewedByName: row.reviewed_by_name,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/disputes/:id", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const parsed = updateDisputeSchema.parse(req.body);

      const updated = await withTransaction(async (client) => {
        const existingRes = await client.query<{
          id: string;
          dispute_reference: string;
          status: string;
          resolution_note: string | null;
        }>(
          `SELECT id, dispute_reference, status, resolution_note
           FROM fincore.disputes
           WHERE id = $1
           FOR UPDATE`,
          [id]
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "DISPUTE_NOT_FOUND", "Dispute not found");
        }

        const allowedNext = VALID_DISPUTE_TRANSITIONS[existing.status] ?? [];
        if (!allowedNext.includes(parsed.status)) {
          throw new AppError(
            409,
            "INVALID_DISPUTE_TRANSITION",
            `Cannot transition dispute from '${existing.status}' to '${parsed.status}'`
          );
        }

        const noteToPersist = parsed.resolutionNote ?? existing.resolution_note;

        const updateRes = await client.query<{ updated_at: string }>(
          `UPDATE fincore.disputes
           SET status = $2,
               resolution_note = $3,
               reviewed_by_user_id = $4,
               updated_at = NOW()
           WHERE id = $1
           RETURNING updated_at`,
          [id, parsed.status, noteToPersist, req.user!.userId]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'DISPUTE_STATUS_UPDATED', 'dispute', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            id,
            JSON.stringify({
              disputeReference: existing.dispute_reference,
              previousStatus: existing.status,
              nextStatus: parsed.status,
              resolutionNote: noteToPersist,
            }),
            req.requestId ?? null,
          ]
        );

        return {
          id,
          disputeReference: existing.dispute_reference,
          status: parsed.status,
          resolutionNote: noteToPersist,
          updatedAt: updateRes.rows[0].updated_at,
        };
      });

      res.status(200).json({ dispute: updated });
    } catch (error) {
      next(error);
    }
  });

  router.get("/reports", async (req, res, next) => {
    try {
      const query = reportsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const values: unknown[] = [];
      const conditions: string[] = [];

      if (query.fromDate) {
        values.push(query.fromDate);
        conditions.push(`created_at >= ($${values.length}::date)::timestamptz`);
      }
      if (query.toDate) {
        values.push(query.toDate);
        conditions.push(`created_at < (($${values.length}::date + INTERVAL '1 day'))::timestamptz`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const [summaryRes, dailyRes] = await Promise.all([
        pool.query<{
          total_volume_paise: string;
          funding_volume_paise: string;
          transfer_volume_paise: string;
          completed_count: string;
          failed_count: string;
        }>(
          `SELECT
             COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::text AS total_volume_paise,
             COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed' AND transaction_type = 'funding'), 0)::text AS funding_volume_paise,
             COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed' AND transaction_type = 'transfer'), 0)::text AS transfer_volume_paise,
             COUNT(*) FILTER (WHERE status = 'completed')::text AS completed_count,
             COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_count
           FROM fincore.transactions
           ${whereClause}`,
          values
        ),
        pool.query<{
          day: string;
          transaction_count: string;
          completed_count: string;
          failed_count: string;
          volume_paise: string;
        }>(
          `SELECT
             TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
             COUNT(*)::text AS transaction_count,
             COUNT(*) FILTER (WHERE status = 'completed')::text AS completed_count,
             COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_count,
             COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::text AS volume_paise
           FROM fincore.transactions
           ${whereClause}
           GROUP BY DATE_TRUNC('day', created_at AT TIME ZONE 'UTC')
           ORDER BY day DESC
           LIMIT 30`,
          values
        ),
      ]);

      const summary = summaryRes.rows[0];
      res.status(200).json({
        simulatedPlatform: true,
        report: {
          totalVolumePaise: summary.total_volume_paise,
          incomingFundingVolumePaise: summary.funding_volume_paise,
          outgoingTransferVolumePaise: summary.transfer_volume_paise,
          completedCount: Number(summary.completed_count),
          failedCount: Number(summary.failed_count),
          dailyActivity: dailyRes.rows.map((row) => ({
            date: row.day,
            transactionCount: Number(row.transaction_count),
            completedCount: Number(row.completed_count),
            failedCount: Number(row.failed_count),
            volumePaise: row.volume_paise,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/customers", async (_req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const rowsRes = await pool.query<{
        id: string;
        email: string;
        full_name: string;
        kyc_status: string;
        wallet_id: string | null;
        wallet_code: string | null;
        wallet_status: string | null;
        balance_paise: string | null;
        held_balance_paise: string | null;
        created_at: string;
      }>(
        `SELECT u.id, u.email, COALESCE(cp.full_name, u.email) AS full_name,
                COALESCE(cp.kyc_status, 'simulated_verified') AS kyc_status,
                w.id AS wallet_id, w.wallet_code, w.status AS wallet_status,
                a.balance_paise::text, a.held_balance_paise::text, u.created_at
         FROM fincore.users u
         LEFT JOIN fincore.customer_profiles cp ON cp.user_id = u.id
         LEFT JOIN fincore.wallets w ON w.user_id = u.id
         LEFT JOIN fincore.accounts a ON a.id = w.account_id
         WHERE u.role = 'customer'
         ORDER BY u.created_at DESC
         LIMIT 50`
      );

      res.status(200).json({
        simulatedPlatform: true,
        customers: rowsRes.rows.map((row) => ({
          id: row.id,
          email: row.email,
          fullName: row.full_name,
          kycStatus: row.kyc_status,
          walletId: row.wallet_id,
          walletCode: row.wallet_code,
          walletStatus: row.wallet_status,
          balancePaise: row.balance_paise ?? "0",
          heldBalancePaise: row.held_balance_paise ?? "0",
          createdAt: row.created_at,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
