import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { evaluateAndPersistRiskAlert, RISK_DISCLAIMER } from "./risk.service.js";

const evaluateRiskSchema = z
  .object({
    transactionId: z.string().uuid().optional(),
    userId: z.string().uuid(),
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
  })
  .strict();

const updateAlertStatusSchema = z
  .object({
    status: z.enum(["open", "investigating", "dismissed", "escalated"]),
    resolutionNote: z.string().trim().min(3).max(400).optional(),
  })
  .strict();

const listAlertsQuerySchema = z.object({
  status: z.enum(["open", "investigating", "dismissed", "escalated"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const uuidParamSchema = z.string().uuid();

export function createRiskRouter(): Router {
  const router = Router();
  router.use(
    requireAuth,
    requireRoles("operations_analyst", "finance_admin", "platform_admin"),
    requireCsrf
  );

  router.get("/", async (req, res, next) => {
    try {
      const query = listAlertsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const values: unknown[] = [];
      const conditions: string[] = [];
      if (query.status) {
        values.push(query.status);
        conditions.push(`ra.status = $${values.length}`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const offset = (query.page - 1) * query.limit;

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM fincore.risk_alerts ra ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");

      const rowsRes = await pool.query<{
        id: string;
        alert_reference: string;
        transaction_id: string | null;
        tx_reference: string | null;
        user_id: string;
        user_email: string;
        wallet_code: string | null;
        risk_score: number;
        severity: string;
        flags: unknown;
        status: string;
        disclaimer: string;
        resolution_note: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT ra.id, ra.alert_reference, ra.transaction_id, t.reference AS tx_reference,
                ra.user_id, u.email AS user_email, w.wallet_code, ra.risk_score, ra.severity,
                ra.flags, ra.status, ra.disclaimer, ra.resolution_note, ra.created_at, ra.updated_at
         FROM fincore.risk_alerts ra
         JOIN fincore.users u ON u.id = ra.user_id
         LEFT JOIN fincore.wallets w ON w.id = ra.wallet_id
         LEFT JOIN fincore.transactions t ON t.id = ra.transaction_id
         ${whereClause}
         ORDER BY ra.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.limit, offset]
      );

      res.status(200).json({
        simulatedPlatform: true,
        decisionSupportDisclaimer: RISK_DISCLAIMER,
        riskAlerts: rowsRes.rows.map((row) => ({
          id: row.id,
          alertReference: row.alert_reference,
          transactionId: row.transaction_id,
          transactionReference: row.tx_reference,
          userId: row.user_id,
          userEmail: row.user_email,
          walletCode: row.wallet_code,
          riskScore: row.risk_score,
          severity: row.severity,
          flags: row.flags,
          status: row.status,
          disclaimer: row.disclaimer,
          resolutionNote: row.resolution_note,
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

  router.post("/evaluate", async (req, res, next) => {
    try {
      const parsed = evaluateRiskSchema.parse(req.body);
      const outcome = await evaluateAndPersistRiskAlert({
        transactionId: parsed.transactionId,
        userId: parsed.userId,
        amountPaise: String(parsed.amountPaise),
        requestId: req.requestId,
      });

      res.status(200).json({
        simulatedPlatform: true,
        ...outcome,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const alertId = uuidParamSchema.parse(req.params.id);
      const parsed = updateAlertStatusSchema.parse(req.body);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const updateRes = await pool.query<{ id: string; status: string; updated_at: string }>(
        `UPDATE fincore.risk_alerts
         SET status = $2,
             resolution_note = COALESCE($3, resolution_note),
             reviewed_by_user_id = $4,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, status, updated_at`,
        [alertId, parsed.status, parsed.resolutionNote ?? null, req.user!.userId]
      );

      if (!updateRes.rows[0]) {
        throw new AppError(404, "RISK_ALERT_NOT_FOUND", "Risk alert not found");
      }

      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'RISK_ALERT_UPDATED', 'risk_alert', $2, $3::jsonb, $4)`,
        [
          req.user!.userId,
          alertId,
          JSON.stringify({ status: parsed.status, resolutionNote: parsed.resolutionNote ?? null }),
          req.requestId ?? null,
        ]
      );

      res.status(200).json({
        riskAlert: {
          id: updateRes.rows[0].id,
          status: updateRes.rows[0].status,
          updatedAt: updateRes.rows[0].updated_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
