import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { createSettlement, transitionSettlement } from "./settlements.service.js";

const createSettlementSchema = z
  .object({
    transactionId: z.string().uuid(),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();

const transitionSettlementSchema = z
  .object({
    status: z.enum(["pending", "processing", "settled", "failed", "cancelled"]),
    failureReason: z.string().trim().max(240).optional(),
  })
  .strict();

const listSettlementsQuerySchema = z.object({
  status: z.enum(["pending", "processing", "settled", "failed", "cancelled"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const uuidParamSchema = z.string().uuid();

export function createSettlementsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post("/", requireRoles("finance_admin", "platform_admin"), async (req, res, next) => {
    try {
      const parsed = createSettlementSchema.parse(req.body);
      const result = await createSettlement({
        actorUserId: req.user!.userId,
        transactionId: parsed.transactionId,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        externalProviderSettlement: false,
        idempotentReplay: result.idempotentReplay,
        settlement: result.settlement,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:id/transition",
    requireRoles("finance_admin", "platform_admin"),
    async (req, res, next) => {
      try {
        const settlementId = uuidParamSchema.parse(req.params.id);
        const parsed = transitionSettlementSchema.parse(req.body);
        const settlement = await transitionSettlement({
          actorUserId: req.user!.userId,
          settlementId,
          nextStatus: parsed.status,
          failureReason: parsed.failureReason,
          requestId: req.requestId,
        });

        res.status(200).json({
          simulatedPlatform: true,
          externalProviderSettlement: false,
          settlement,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    "/",
    requireRoles("operations_analyst", "finance_admin", "platform_admin"),
    async (req, res, next) => {
      try {
        const query = listSettlementsQuerySchema.parse(req.query);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const values: unknown[] = [];
        const conditions: string[] = [];
        if (query.status) {
          values.push(query.status);
          conditions.push(`s.status = $${values.length}`);
        }
        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

        const countRes = await pool.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM fincore.settlements s ${whereClause}`,
          values
        );
        const total = Number(countRes.rows[0]?.total ?? "0");
        const offset = (query.page - 1) * query.limit;

        const rowsRes = await pool.query<{
          id: string;
          settlement_reference: string;
          transaction_id: string;
          tx_reference: string;
          source_account_id: string;
          destination_account_id: string;
          amount_paise: string;
          currency: string;
          status: string;
          settlement_channel: string;
          failure_reason: string | null;
          settled_at: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT s.id, s.settlement_reference, s.transaction_id, t.reference AS tx_reference,
                  s.source_account_id, s.destination_account_id, s.amount_paise::text, s.currency,
                  s.status, s.settlement_channel, s.failure_reason, s.settled_at,
                  s.created_at, s.updated_at
           FROM fincore.settlements s
           JOIN fincore.transactions t ON t.id = s.transaction_id
           ${whereClause}
           ORDER BY s.created_at DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, query.limit, offset]
        );

        res.status(200).json({
          simulatedPlatform: true,
          externalProviderSettlement: false,
          settlements: rowsRes.rows.map((row) => ({
            id: row.id,
            settlementReference: row.settlement_reference,
            transactionId: row.transaction_id,
            transactionReference: row.tx_reference,
            sourceAccountId: row.source_account_id,
            destinationAccountId: row.destination_account_id,
            amountPaise: row.amount_paise,
            currency: row.currency,
            status: row.status,
            settlementChannel: row.settlement_channel,
            failureReason: row.failure_reason,
            settledAt: row.settled_at,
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
    }
  );

  router.get(
    "/:id",
    requireRoles("operations_analyst", "finance_admin", "platform_admin"),
    async (req, res, next) => {
      try {
        const id = uuidParamSchema.parse(req.params.id);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const result = await pool.query<{
          id: string;
          settlement_reference: string;
          transaction_id: string;
          tx_reference: string;
          source_account_id: string;
          destination_account_id: string;
          amount_paise: string;
          currency: string;
          status: string;
          settlement_channel: string;
          failure_reason: string | null;
          settled_at: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT s.id, s.settlement_reference, s.transaction_id, t.reference AS tx_reference,
                  s.source_account_id, s.destination_account_id, s.amount_paise::text, s.currency,
                  s.status, s.settlement_channel, s.failure_reason, s.settled_at,
                  s.created_at, s.updated_at
           FROM fincore.settlements s
           JOIN fincore.transactions t ON t.id = s.transaction_id
           WHERE s.id = $1`,
          [id]
        );

        const row = result.rows[0];
        if (!row) {
          throw new AppError(404, "SETTLEMENT_NOT_FOUND", "Settlement record not found");
        }

        res.status(200).json({
          simulatedPlatform: true,
          externalProviderSettlement: false,
          settlement: {
            id: row.id,
            settlementReference: row.settlement_reference,
            transactionId: row.transaction_id,
            transactionReference: row.tx_reference,
            sourceAccountId: row.source_account_id,
            destinationAccountId: row.destination_account_id,
            amountPaise: row.amount_paise,
            currency: row.currency,
            status: row.status,
            settlementChannel: row.settlement_channel,
            failureReason: row.failure_reason,
            settledAt: row.settled_at,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          },
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
