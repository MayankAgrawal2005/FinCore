import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const listTransactionsQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(["pending", "completed", "failed"]).optional(),
  transactionType: z.enum(["funding", "transfer", "refund", "reversal"]).optional(),
  direction: z.enum(["incoming", "outgoing"]).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const uuidParamSchema = z.string().uuid();

export function createTransactionsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res, next) => {
    try {
      const query = listTransactionsQuerySchema.parse(req.query);
      if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
        throw new AppError(400, "INVALID_DATE_RANGE", "fromDate must be on or before toDate");
      }

      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const walletRes = await pool.query<{ id: string }>(
        `SELECT id FROM fincore.wallets WHERE user_id = $1`,
        [req.user!.userId]
      );
      const myWallet = walletRes.rows[0];
      if (!myWallet) {
        throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found for authenticated user");
      }

      const values: unknown[] = [myWallet.id];
      const conditions: string[] = [];

      if (query.direction === "incoming") {
        conditions.push(`t.destination_wallet_id = $1`);
      } else if (query.direction === "outgoing") {
        conditions.push(`t.source_wallet_id = $1`);
      } else {
        conditions.push(`(t.source_wallet_id = $1 OR t.destination_wallet_id = $1)`);
      }

      if (query.status) {
        values.push(query.status);
        conditions.push(`t.status = $${values.length}`);
      }

      if (query.transactionType) {
        values.push(query.transactionType);
        conditions.push(`t.transaction_type = $${values.length}`);
      }

      if (query.search) {
        values.push(`%${query.search}%`);
        conditions.push(
          `(t.reference ILIKE $${values.length} OR COALESCE(t.description, '') ILIKE $${values.length})`
        );
      }

      if (query.fromDate) {
        values.push(query.fromDate);
        conditions.push(`t.created_at >= ($${values.length}::date)::timestamptz`);
      }

      if (query.toDate) {
        values.push(query.toDate);
        conditions.push(`t.created_at < (($${values.length}::date + INTERVAL '1 day'))::timestamptz`);
      }

      const whereClause = conditions.join(" AND ");

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM fincore.transactions t
         WHERE ${whereClause}`,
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
        direction: "incoming" | "outgoing";
        counterparty_name: string;
        counterparty_wallet_code: string | null;
        created_at: string;
      }>(
        `SELECT
           t.id,
           t.reference,
           t.transaction_type,
           t.status,
           t.amount_paise::text,
           t.currency,
           t.description,
           t.failure_reason,
           CASE WHEN t.destination_wallet_id = $1 THEN 'incoming' ELSE 'outgoing' END AS direction,
           CASE
             WHEN t.transaction_type = 'funding' THEN 'FinCore Simulated Funding'
             WHEN t.destination_wallet_id = $1 THEN COALESCE(src_cp.full_name, 'Customer Wallet')
             ELSE COALESCE(dst_cp.full_name, 'Customer Wallet')
           END AS counterparty_name,
           CASE
             WHEN t.transaction_type = 'funding' THEN NULL
             WHEN t.destination_wallet_id = $1 THEN src_w.wallet_code
             ELSE dst_w.wallet_code
           END AS counterparty_wallet_code,
           t.created_at
         FROM fincore.transactions t
         LEFT JOIN fincore.wallets src_w ON src_w.id = t.source_wallet_id
         LEFT JOIN fincore.customer_profiles src_cp ON src_cp.user_id = src_w.user_id
         JOIN fincore.wallets dst_w ON dst_w.id = t.destination_wallet_id
         LEFT JOIN fincore.customer_profiles dst_cp ON dst_cp.user_id = dst_w.user_id
         WHERE ${whereClause}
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
          direction: row.direction,
          counterpartyName: row.counterparty_name,
          counterpartyWalletCode: row.counterparty_wallet_code,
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

  router.get("/:id", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);

      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const walletRes = await pool.query<{ id: string }>(
        `SELECT id FROM fincore.wallets WHERE user_id = $1`,
        [req.user!.userId]
      );
      const myWallet = walletRes.rows[0];
      if (!myWallet) {
        throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found");
      }

      const txRes = await pool.query<{
        id: string;
        reference: string;
        transaction_type: string;
        status: string;
        amount_paise: string;
        currency: string;
        description: string | null;
        failure_reason: string | null;
        direction: "incoming" | "outgoing";
        source_wallet_code: string | null;
        destination_wallet_code: string;
        counterparty_name: string;
        created_at: string;
      }>(
        `SELECT
           t.id,
           t.reference,
           t.transaction_type,
           t.status,
           t.amount_paise::text,
           t.currency,
           t.description,
           t.failure_reason,
           CASE WHEN t.destination_wallet_id = $2 THEN 'incoming' ELSE 'outgoing' END AS direction,
           src_w.wallet_code AS source_wallet_code,
           dst_w.wallet_code AS destination_wallet_code,
           CASE
             WHEN t.transaction_type = 'funding' THEN 'FinCore Simulated Funding'
             WHEN t.destination_wallet_id = $2 THEN COALESCE(src_cp.full_name, 'Customer Wallet')
             ELSE COALESCE(dst_cp.full_name, 'Customer Wallet')
           END AS counterparty_name,
           t.created_at
         FROM fincore.transactions t
         LEFT JOIN fincore.wallets src_w ON src_w.id = t.source_wallet_id
         LEFT JOIN fincore.customer_profiles src_cp ON src_cp.user_id = src_w.user_id
         JOIN fincore.wallets dst_w ON dst_w.id = t.destination_wallet_id
         LEFT JOIN fincore.customer_profiles dst_cp ON dst_cp.user_id = dst_w.user_id
         WHERE t.id = $1 AND (t.source_wallet_id = $2 OR t.destination_wallet_id = $2)`,
        [id, myWallet.id]
      );

      const tx = txRes.rows[0];
      if (!tx) {
        throw new AppError(404, "TRANSACTION_NOT_FOUND", "Transaction not found");
      }

      const ledgerRes = await pool.query<{
        entry_type: string;
        amount_paise: string;
        account_type: string;
      }>(
        `SELECT le.entry_type, le.amount_paise::text, a.account_type
         FROM fincore.ledger_entries le
         JOIN fincore.accounts a ON a.id = le.account_id
         WHERE le.transaction_id = $1
         ORDER BY le.created_at ASC`,
        [tx.id]
      );

      res.status(200).json({
        transaction: {
          id: tx.id,
          reference: tx.reference,
          transactionType: tx.transaction_type,
          status: tx.status,
          amountPaise: tx.amount_paise,
          currency: tx.currency,
          description: tx.description,
          failureReason: tx.failure_reason,
          direction: tx.direction,
          sourceWalletCode: tx.source_wallet_code,
          destinationWalletCode: tx.destination_wallet_code,
          counterpartyName: tx.counterparty_name,
          createdAt: tx.created_at,
          ledgerEntries: ledgerRes.rows.map((e) => ({
            entryType: e.entry_type,
            amountPaise: e.amount_paise,
            accountType: e.account_type,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
