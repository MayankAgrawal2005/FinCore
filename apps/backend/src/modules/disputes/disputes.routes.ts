import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { requireAuth, requireCsrf } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const createDisputeSchema = z
  .object({
    transactionId: z.string().uuid(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

const uuidParamSchema = z.string().uuid();

export function createDisputesRouter(): Router {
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
        dispute_reference: string;
        transaction_id: string;
        transaction_reference: string;
        amount_paise: string;
        reason: string;
        status: string;
        resolution_note: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT d.id, d.dispute_reference, d.transaction_id, t.reference AS transaction_reference,
                t.amount_paise::text, d.reason, d.status, d.resolution_note, d.created_at, d.updated_at
         FROM fincore.disputes d
         JOIN fincore.transactions t ON t.id = d.transaction_id
         WHERE d.raised_by_user_id = $1
         ORDER BY d.created_at DESC`,
        [req.user!.userId]
      );

      res.status(200).json({
        disputes: result.rows.map((row) => ({
          id: row.id,
          disputeReference: row.dispute_reference,
          transactionId: row.transaction_id,
          transactionReference: row.transaction_reference,
          amountPaise: row.amount_paise,
          reason: row.reason,
          status: row.status,
          resolutionNote: row.resolution_note,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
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

      const isStaff = ["support_agent", "operations_analyst", "finance_admin"].includes(
        req.user!.role
      );
      const result = await pool.query<{
        id: string;
        dispute_reference: string;
        transaction_id: string;
        transaction_reference: string;
        amount_paise: string;
        raised_by_user_id: string;
        customer_name: string;
        reason: string;
        status: string;
        resolution_note: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT d.id, d.dispute_reference, d.transaction_id, t.reference AS transaction_reference,
                t.amount_paise::text, d.raised_by_user_id, cp.full_name AS customer_name,
                d.reason, d.status, d.resolution_note, d.created_at, d.updated_at
         FROM fincore.disputes d
         JOIN fincore.transactions t ON t.id = d.transaction_id
         JOIN fincore.customer_profiles cp ON cp.user_id = d.raised_by_user_id
         WHERE d.id = $1`,
        [id]
      );

      const row = result.rows[0];
      if (!row || (!isStaff && row.raised_by_user_id !== req.user!.userId)) {
        throw new AppError(404, "DISPUTE_NOT_FOUND", "Dispute not found");
      }

      res.status(200).json({
        dispute: {
          id: row.id,
          disputeReference: row.dispute_reference,
          transactionId: row.transaction_id,
          transactionReference: row.transaction_reference,
          amountPaise: row.amount_paise,
          customerName: row.customer_name,
          reason: row.reason,
          status: row.status,
          resolutionNote: row.resolution_note,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const parsed = createDisputeSchema.parse(req.body);

      const created = await withTransaction(async (client) => {
        const walletRes = await client.query<{ id: string }>(
          `SELECT id FROM fincore.wallets WHERE user_id = $1`,
          [req.user!.userId]
        );
        const myWallet = walletRes.rows[0];
        if (!myWallet) {
          throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found");
        }

        const txRes = await client.query<{ id: string; reference: string; amount_paise: string }>(
          `SELECT id, reference, amount_paise::text
           FROM fincore.transactions
           WHERE id = $1 AND (source_wallet_id = $2 OR destination_wallet_id = $2)`,
          [parsed.transactionId, myWallet.id]
        );
        const tx = txRes.rows[0];
        if (!tx) {
          throw new AppError(404, "TRANSACTION_NOT_FOUND", "Eligible transaction not found for your account");
        }

        const existing = await client.query<{ id: string }>(
          `SELECT id FROM fincore.disputes WHERE transaction_id = $1 AND raised_by_user_id = $2`,
          [parsed.transactionId, req.user!.userId]
        );
        if (existing.rows[0]) {
          throw new AppError(409, "DISPUTE_ALREADY_EXISTS", "You have already raised a dispute for this transaction");
        }

        const disputeReference = `DSP-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
        const inserted = await client.query<{ id: string; created_at: string; updated_at: string }>(
          `INSERT INTO fincore.disputes (
             dispute_reference, transaction_id, raised_by_user_id, reason, status
           )
           VALUES ($1, $2, $3, $4, 'open')
           RETURNING id, created_at, updated_at`,
          [disputeReference, parsed.transactionId, req.user!.userId, parsed.reason]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'DISPUTE_CREATED', 'dispute', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            inserted.rows[0].id,
            JSON.stringify({ disputeReference, transactionId: parsed.transactionId }),
            req.requestId ?? null,
          ]
        );

        return {
          id: inserted.rows[0].id,
          disputeReference,
          transactionId: tx.id,
          transactionReference: tx.reference,
          amountPaise: tx.amount_paise,
          reason: parsed.reason,
          status: "open",
          resolutionNote: null,
          createdAt: inserted.rows[0].created_at,
          updatedAt: inserted.rows[0].updated_at,
        };
      });

      res.status(201).json({ dispute: created });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
