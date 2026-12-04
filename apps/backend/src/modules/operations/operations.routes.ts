import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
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

const opsCustomersQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
});

const opsAuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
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

const OPERATIONAL_AUDIT_ENTITY_TYPES = [
  "transaction",
  "transfer",
  "funding",
  "payment_intent",
  "refund",
  "reversal",
  "hold",
  "settlement",
  "dispute",
  "risk_alert",
  "reconciliation",
];

async function verifyGlobalLedgerWithPython(
  totalCreditsPaise: string,
  totalDebitsPaise: string,
  requestId?: string
): Promise<{
  service: string;
  verified: boolean;
  isBalanced: boolean | null;
  variancePaise: string | null;
  reason?: string;
}> {
  const creditsNum = Number(totalCreditsPaise);
  const debitsNum = Number(totalDebitsPaise);
  if (
    !Number.isSafeInteger(creditsNum) ||
    !Number.isSafeInteger(debitsNum) ||
    creditsNum < 0 ||
    debitsNum < 0 ||
    creditsNum > 1_000_000_000_000 ||
    debitsNum > 1_000_000_000_000
  ) {
    return {
      service: "fastapi-decimal",
      verified: false,
      isBalanced: null,
      variancePaise: null,
      reason: "Aggregate exceeds single-entry verification limit",
    };
  }

  const entries: Array<{ entry_type: "credit" | "debit"; amount_paise: number }> = [];
  if (creditsNum > 0) entries.push({ entry_type: "credit", amount_paise: creditsNum });
  if (debitsNum > 0) entries.push({ entry_type: "debit", amount_paise: debitsNum });

  try {
    const response = await fetch(`${env.ANALYTICS_SERVICE_URL.replace(/\/$/, "")}/api/v1/calculations/reconcile`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(requestId ? { "x-request-id": requestId } : {}),
      },
      body: JSON.stringify({
        cached_balance_paise: 0,
        normal_balance: "credit",
        entries,
      }),
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });

    if (!response.ok) {
      return {
        service: "fastapi-decimal",
        verified: false,
        isBalanced: null,
        variancePaise: null,
        reason: `HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as {
      is_reconciled?: boolean;
      variance_paise?: string;
    };

    return {
      service: "fastapi-decimal",
      verified: true,
      isBalanced: Boolean(payload.is_reconciled),
      variancePaise: payload.variance_paise ?? "0",
    };
  } catch {
    return {
      service: "fastapi-decimal",
      verified: false,
      isBalanced: null,
      variancePaise: null,
      reason: "Python calculation service unreachable",
    };
  }
}

export function createOperationsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRoles(...STAFF_ROLES), requireCsrf);

  router.get("/overview", async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const role = req.user!.role;

      if (role === "platform_admin") {
        const [usersRes, rolesRes, sessionsRes, auditRes] = await Promise.all([
          pool.query<{ total_users: string; active_users: string; disabled_users: string }>(`
            SELECT
              COUNT(*)::text AS total_users,
              COUNT(*) FILTER (WHERE is_active = true)::text AS active_users,
              COUNT(*) FILTER (WHERE is_active = false)::text AS disabled_users
            FROM fincore.users
          `),
          pool.query<{ role: string; count: string }>(`
            SELECT role, COUNT(*)::text AS count
            FROM fincore.users
            GROUP BY role
            ORDER BY role ASC
          `),
          pool.query<{ active_sessions: string }>(`
            SELECT COUNT(*)::text AS active_sessions
            FROM fincore.refresh_sessions
            WHERE revoked_at IS NULL AND expires_at > NOW()
          `),
          pool.query<{ security_events_24h: string }>(`
            SELECT COUNT(*)::text AS security_events_24h
            FROM fincore.audit_logs
            WHERE created_at >= NOW() - INTERVAL '24 hours'
          `),
        ]);

        const uStats = usersRes.rows[0];
        res.status(200).json({
          simulatedPlatform: true,
          role,
          overview: {
            platformMetrics: {
              totalUsers: Number(uStats?.total_users ?? 0),
              activeUsers: Number(uStats?.active_users ?? 0),
              disabledUsers: Number(uStats?.disabled_users ?? 0),
              activeSessions: Number(sessionsRes.rows[0]?.active_sessions ?? 0),
              auditEvents24h: Number(auditRes.rows[0]?.security_events_24h ?? 0),
              roleBreakdown: rolesRes.rows.map((r) => ({ role: r.role, count: Number(r.count) })),
            },
          },
        });
        return;
      }

      if (role === "support_agent") {
        const [disputeCountsRes, baseCountsRes, recentDisputesRes, recentTxRes] = await Promise.all([
          pool.query<{
            open_disputes: string;
            in_review_disputes: string;
            resolved_disputes: string;
            rejected_disputes: string;
            total_disputes: string;
          }>(`
            SELECT
              COUNT(*) FILTER (WHERE status = 'open')::text AS open_disputes,
              COUNT(*) FILTER (WHERE status = 'in_review')::text AS in_review_disputes,
              COUNT(*) FILTER (WHERE status = 'resolved')::text AS resolved_disputes,
              COUNT(*) FILTER (WHERE status = 'rejected')::text AS rejected_disputes,
              COUNT(*)::text AS total_disputes
            FROM fincore.disputes
          `),
          pool.query<{ total_customers: string; total_wallets: string; total_transactions: string }>(`
            SELECT
              (SELECT COUNT(*)::text FROM fincore.users WHERE role = 'customer') AS total_customers,
              (SELECT COUNT(*)::text FROM fincore.wallets) AS total_wallets,
              (SELECT COUNT(*)::text FROM fincore.transactions) AS total_transactions
          `),
          pool.query<{
            id: string;
            dispute_reference: string;
            transaction_reference: string;
            customer_name: string;
            status: string;
            created_at: string;
          }>(`
            SELECT d.id, d.dispute_reference, t.reference AS transaction_reference,
                   COALESCE(cp.full_name, 'Customer') AS customer_name, d.status, d.created_at
            FROM fincore.disputes d
            JOIN fincore.transactions t ON t.id = d.transaction_id
            LEFT JOIN fincore.customer_profiles cp ON cp.user_id = d.raised_by_user_id
            ORDER BY d.created_at DESC
            LIMIT 6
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

        const dc = disputeCountsRes.rows[0];
        const bc = baseCountsRes.rows[0];
        res.status(200).json({
          simulatedPlatform: true,
          role,
          overview: {
            totalCustomers: Number(bc?.total_customers ?? 0),
            totalWallets: Number(bc?.total_wallets ?? 0),
            totalTransactions: Number(bc?.total_transactions ?? 0),
            openDisputes: Number(dc?.open_disputes ?? 0) + Number(dc?.in_review_disputes ?? 0),
            supportMetrics: {
              openDisputes: Number(dc?.open_disputes ?? 0),
              inReviewDisputes: Number(dc?.in_review_disputes ?? 0),
              resolvedDisputes: Number(dc?.resolved_disputes ?? 0),
              rejectedDisputes: Number(dc?.rejected_disputes ?? 0),
              totalDisputes: Number(dc?.total_disputes ?? 0),
            },
            recentDisputes: recentDisputesRes.rows.map((row) => ({
              id: row.id,
              disputeReference: row.dispute_reference,
              transactionReference: row.transaction_reference,
              customerName: row.customer_name,
              status: row.status,
              createdAt: row.created_at,
            })),
            recentActivity: recentTxRes.rows.map((row) => ({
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
        return;
      }

      const [countsRes, recentRes, opsExtraRes, alertsRes] = await Promise.all([
        pool.query<{
          total_customers: string;
          total_wallets: string;
          total_transactions: string;
          completed_transactions: string;
          failed_transactions: string;
          pending_transactions: string;
          total_volume_paise: string;
          funding_volume_paise: string;
          transfer_volume_paise: string;
          open_disputes: string;
        }>(`
          SELECT
            (SELECT COUNT(*)::text FROM fincore.users WHERE role = 'customer') AS total_customers,
            (SELECT COUNT(*)::text FROM fincore.wallets) AS total_wallets,
            (SELECT COUNT(*)::text FROM fincore.transactions) AS total_transactions,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE status = 'completed') AS completed_transactions,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE status = 'failed') AS failed_transactions,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE status = 'pending') AS pending_transactions,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.transactions WHERE status = 'completed') AS total_volume_paise,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.transactions WHERE status = 'completed' AND transaction_type = 'funding') AS funding_volume_paise,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.transactions WHERE status = 'completed' AND transaction_type = 'transfer') AS transfer_volume_paise,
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
        pool.query<{
          open_risk_alerts: string;
          high_risk_alerts: string;
          pending_settlements: string;
          failed_settlements: string;
          active_holds_count: string;
          active_holds_paise: string;
          refunded_count: string;
          refunded_paise: string;
          reversed_count: string;
          reversed_paise: string;
          last_24h_tx_count: string;
        }>(`
          SELECT
            (SELECT COUNT(*)::text FROM fincore.risk_alerts WHERE status = 'open') AS open_risk_alerts,
            (SELECT COUNT(*)::text FROM fincore.risk_alerts WHERE status = 'open' AND severity IN ('high', 'critical')) AS high_risk_alerts,
            (SELECT COUNT(*)::text FROM fincore.settlements WHERE status IN ('pending', 'processing')) AS pending_settlements,
            (SELECT COUNT(*)::text FROM fincore.settlements WHERE status = 'failed') AS failed_settlements,
            (SELECT COUNT(*)::text FROM fincore.holds WHERE status = 'active') AS active_holds_count,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.holds WHERE status = 'active') AS active_holds_paise,
            (SELECT COUNT(*)::text FROM fincore.refunds WHERE status = 'completed') AS refunded_count,
            (SELECT COALESCE(SUM(amount_paise), 0)::text FROM fincore.refunds WHERE status = 'completed') AS refunded_paise,
            (SELECT COUNT(*)::text FROM fincore.reversals) AS reversed_count,
            (SELECT COALESCE(SUM(t.amount_paise), 0)::text
             FROM fincore.reversals r
             JOIN fincore.transactions t ON t.id = r.original_transaction_id) AS reversed_paise,
            (SELECT COUNT(*)::text FROM fincore.transactions WHERE created_at >= NOW() - INTERVAL '24 hours') AS last_24h_tx_count
        `),
        pool.query<{
          id: string;
          alert_reference: string;
          severity: string;
          flags: Array<{ code?: string }> | null;
          status: string;
          created_at: string;
        }>(`
          SELECT id, alert_reference, severity, flags, status, created_at
          FROM fincore.risk_alerts
          ORDER BY created_at DESC
          LIMIT 5
        `),
      ]);

      const stats = countsRes.rows[0];
      const extra = opsExtraRes.rows[0];
      const totalTx = Number(stats.total_transactions);
      const completedTx = Number(stats.completed_transactions);
      const successRatePct = totalTx > 0 ? Math.round((completedTx / totalTx) * 1000) / 10 : 100;

      res.status(200).json({
        simulatedPlatform: true,
        role,
        overview: {
          totalCustomers: Number(stats.total_customers),
          totalWallets: Number(stats.total_wallets),
          totalTransactions: totalTx,
          completedTransactions: completedTx,
          failedTransactions: Number(stats.failed_transactions),
          pendingTransactions: Number(stats.pending_transactions),
          totalVolumePaise: stats.total_volume_paise,
          openDisputes: Number(stats.open_disputes),
          analystMetrics: {
            successRatePct,
            openRiskAlerts: Number(extra.open_risk_alerts),
            highRiskAlerts: Number(extra.high_risk_alerts),
            pendingSettlements: Number(extra.pending_settlements),
            failedSettlements: Number(extra.failed_settlements),
            last24hTransactions: Number(extra.last_24h_tx_count),
            recentRiskAlerts: alertsRes.rows.map((a) => ({
              id: a.id,
              alertReference: a.alert_reference,
              ruleCode:
                Array.isArray(a.flags) && typeof a.flags[0]?.code === "string"
                  ? a.flags[0].code
                  : a.alert_reference,
              severity: a.severity,
              status: a.status,
              createdAt: a.created_at,
            })),
          },
          financeMetrics:
            role === "finance_admin"
              ? {
                  incomingFundingVolumePaise: stats.funding_volume_paise,
                  outgoingTransferVolumePaise: stats.transfer_volume_paise,
                  refundedCount: Number(extra.refunded_count),
                  refundedVolumePaise: extra.refunded_paise,
                  reversedCount: Number(extra.reversed_count),
                  reversedVolumePaise: extra.reversed_paise,
                  activeHoldsCount: Number(extra.active_holds_count),
                  activeHoldsPaise: extra.active_holds_paise,
                  pendingSettlements: Number(extra.pending_settlements),
                }
              : undefined,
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

  router.get(
    "/transactions",
    requireRoles("support_agent", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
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
    }
  );

  router.get(
    "/disputes",
    requireRoles("support_agent", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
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
    }
  );

  router.get(
    "/dispute-activity",
    requireRoles("support_agent", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const query = opsAuditQuerySchema.parse(req.query);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const result = await pool.query<{
          id: string;
          action: string;
          entity_id: string | null;
          metadata: Record<string, unknown>;
          actor_name: string | null;
          created_at: string;
        }>(
          `SELECT al.id, al.action, al.entity_id, al.metadata,
                  COALESCE(cp.full_name, u.role) AS actor_name,
                  al.created_at
           FROM fincore.audit_logs al
           LEFT JOIN fincore.users u ON u.id = al.actor_user_id
           LEFT JOIN fincore.customer_profiles cp ON cp.user_id = al.actor_user_id
           WHERE al.entity_type = 'dispute'
           ORDER BY al.created_at DESC
           LIMIT $1`,
          [query.limit]
        );

        res.status(200).json({
          simulatedPlatform: true,
          activity: result.rows.map((row) => ({
            id: row.id,
            action: row.action,
            entityId: row.entity_id,
            metadata: row.metadata,
            actorName: row.actor_name ?? "Support Staff",
            createdAt: row.created_at,
          })),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.patch("/disputes/:id", requireRoles("support_agent"), async (req, res, next) => {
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

  router.get(
    "/audit-logs",
    requireRoles("operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const query = opsAuditQuerySchema.parse(req.query);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const result = await pool.query<{
          id: string;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Record<string, unknown>;
          request_id: string | null;
          actor_role: string | null;
          created_at: string;
        }>(
          `SELECT al.id, al.action, al.entity_type, al.entity_id, al.metadata,
                  al.request_id, u.role AS actor_role, al.created_at
           FROM fincore.audit_logs al
           LEFT JOIN fincore.users u ON u.id = al.actor_user_id
           WHERE al.entity_type = ANY($1::text[])
           ORDER BY al.created_at DESC
           LIMIT $2`,
          [OPERATIONAL_AUDIT_ENTITY_TYPES, query.limit]
        );

        res.status(200).json({
          simulatedPlatform: true,
          scope: "operational_financial",
          auditLogs: result.rows.map((row) => ({
            id: row.id,
            action: row.action,
            entityType: row.entity_type,
            entityId: row.entity_id,
            metadata: row.metadata,
            requestId: row.request_id,
            actorRole: row.actor_role ?? "system",
            createdAt: row.created_at,
          })),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    "/reports",
    requireRoles("operations_analyst", "finance_admin"),
    async (req, res, next) => {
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
          conditions.push(`t.created_at >= ($${values.length}::date)::timestamptz`);
        }
        if (query.toDate) {
          values.push(query.toDate);
          conditions.push(`t.created_at < (($${values.length}::date + INTERVAL '1 day'))::timestamptz`);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
        const refundConditions = conditions.map((c) => c.replace("t.created_at", "r.created_at"));
        const refundWhere = refundConditions.length > 0 ? `WHERE ${refundConditions.join(" AND ")}` : "";
        const revConditions = conditions.map((c) => c.replace("t.created_at", "rev.created_at"));
        const revWhere = revConditions.length > 0 ? `WHERE ${revConditions.join(" AND ")}` : "";
        const piConditions = conditions.map((c) => c.replace("t.created_at", "pi.created_at"));
        const piBaseWhere = [`pi.status = 'succeeded'`, `pi.provider LIKE 'razorpay%'`, ...piConditions];
        const piWhere = `WHERE ${piBaseWhere.join(" AND ")}`;

        const [summaryRes, dailyRes, razorpayRes, refundsRes, reversalsRes, velocityRes, ledgerRes] =
          await Promise.all([
            pool.query<{
              total_volume_paise: string;
              funding_volume_paise: string;
              funding_count: string;
              transfer_volume_paise: string;
              completed_count: string;
              pending_count: string;
              failed_count: string;
            }>(
              `SELECT
                 COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::text AS total_volume_paise,
                 COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed' AND transaction_type = 'funding'), 0)::text AS funding_volume_paise,
                 COUNT(*) FILTER (WHERE status = 'completed' AND transaction_type = 'funding')::text AS funding_count,
                 COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed' AND transaction_type = 'transfer'), 0)::text AS transfer_volume_paise,
                 COUNT(*) FILTER (WHERE status = 'completed')::text AS completed_count,
                 COUNT(*) FILTER (WHERE status = 'pending')::text AS pending_count,
                 COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_count
               FROM fincore.transactions t
               ${whereClause}`,
              values
            ),
            pool.query<{
              day: string;
              transaction_count: string;
              completed_count: string;
              pending_count: string;
              failed_count: string;
              volume_paise: string;
              funding_paise: string;
              transfer_paise: string;
            }>(
              `SELECT
                 TO_CHAR(DATE_TRUNC('day', t.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                 COUNT(*)::text AS transaction_count,
                 COUNT(*) FILTER (WHERE t.status = 'completed')::text AS completed_count,
                 COUNT(*) FILTER (WHERE t.status = 'pending')::text AS pending_count,
                 COUNT(*) FILTER (WHERE t.status = 'failed')::text AS failed_count,
                 COALESCE(SUM(t.amount_paise) FILTER (WHERE t.status = 'completed'), 0)::text AS volume_paise,
                 COALESCE(SUM(t.amount_paise) FILTER (WHERE t.status = 'completed' AND t.transaction_type = 'funding'), 0)::text AS funding_paise,
                 COALESCE(SUM(t.amount_paise) FILTER (WHERE t.status = 'completed' AND t.transaction_type = 'transfer'), 0)::text AS transfer_paise
               FROM fincore.transactions t
               ${whereClause}
               GROUP BY DATE_TRUNC('day', t.created_at AT TIME ZONE 'UTC')
               ORDER BY day DESC
               LIMIT 30`,
              values
            ),
            pool.query<{
              razorpay_count: string;
              razorpay_volume_paise: string;
            }>(
              `SELECT
                 COUNT(*)::text AS razorpay_count,
                 COALESCE(SUM(pi.amount_paise), 0)::text AS razorpay_volume_paise
               FROM fincore.payment_intents pi
               ${piWhere}`,
              values
            ),
            pool.query<{ completed_refunds_count: string; completed_refunds_paise: string }>(
              `SELECT
                 COUNT(*) FILTER (WHERE r.status = 'completed')::text AS completed_refunds_count,
                 COALESCE(SUM(r.amount_paise) FILTER (WHERE r.status = 'completed'), 0)::text AS completed_refunds_paise
               FROM fincore.refunds r
               ${refundWhere}`,
              values
            ),
            pool.query<{ reversals_count: string; reversals_paise: string }>(
              `SELECT
                 COUNT(*)::text AS reversals_count,
                 COALESCE(SUM(t.amount_paise), 0)::text AS reversals_paise
               FROM fincore.reversals rev
               JOIN fincore.transactions t ON t.id = rev.original_transaction_id
               ${revWhere}`,
              values
            ),
            pool.query<{ last_24h_count: string; last_24h_volume_paise: string }>(`
              SELECT
                COUNT(*)::text AS last_24h_count,
                COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::text AS last_24h_volume_paise
              FROM fincore.transactions
              WHERE created_at >= NOW() - INTERVAL '24 hours'
            `),
            pool.query<{ total_credits_paise: string; total_debits_paise: string }>(`
              SELECT
                COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'credit'), 0)::text AS total_credits_paise,
                COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'debit'), 0)::text AS total_debits_paise
              FROM fincore.ledger_entries
            `),
          ]);

        const summary = summaryRes.rows[0];
        const razorpaySource = razorpayRes.rows[0];
        const refunds = refundsRes.rows[0];
        const reversals = reversalsRes.rows[0];
        const velocity = velocityRes.rows[0];
        const ledger = ledgerRes.rows[0];

        const fundingBig = BigInt(summary.funding_volume_paise);
        const razorpayCountNum = Number(razorpaySource?.razorpay_count ?? 0);
        const razorpayVolBig = BigInt(razorpaySource?.razorpay_volume_paise ?? "0");
        const fundingCountNum = Number(summary.funding_count ?? 0);
        const simulatedCountNum = Math.max(0, fundingCountNum - razorpayCountNum);
        const simulatedVolBig = fundingBig > razorpayVolBig ? fundingBig - razorpayVolBig : 0n;
        const refundedBig = BigInt(refunds.completed_refunds_paise);
        const reversedBig = BigInt(reversals.reversals_paise);
        const netFlowPaise = (fundingBig - refundedBig - reversedBig).toString();

        const completedCountNum = Number(summary.completed_count);
        const avgTransactionPaise =
          completedCountNum > 0
            ? (BigInt(summary.total_volume_paise) / BigInt(completedCountNum)).toString()
            : "0";

        const creditsBig = BigInt(ledger.total_credits_paise);
        const debitsBig = BigInt(ledger.total_debits_paise);
        const varianceBig = creditsBig - debitsBig;

        const pythonAnalytics = await verifyGlobalLedgerWithPython(
          ledger.total_credits_paise,
          ledger.total_debits_paise,
          req.requestId
        );

        res.status(200).json({
          simulatedPlatform: true,
          report: {
            totalVolumePaise: summary.total_volume_paise,
            incomingFundingVolumePaise: summary.funding_volume_paise,
            outgoingTransferVolumePaise: summary.transfer_volume_paise,
            refundedCount: Number(refunds.completed_refunds_count),
            refundedVolumePaise: refunds.completed_refunds_paise,
            reversalsCount: Number(reversals.reversals_count),
            reversedVolumePaise: reversals.reversals_paise,
            netFlowPaise,
            completedCount: completedCountNum,
            pendingCount: Number(summary.pending_count),
            failedCount: Number(summary.failed_count),
            fundingBreakdown: {
              razorpayCount: razorpayCountNum,
              razorpayVolumePaise: razorpayVolBig.toString(),
              simulatedCount: simulatedCountNum,
              simulatedVolumePaise: simulatedVolBig.toString(),
            },
            velocityMetrics: {
              last24hCount: Number(velocity.last_24h_count),
              last24hVolumePaise: velocity.last_24h_volume_paise,
              avgTransactionPaise,
              activeDaysCount: dailyRes.rows.length,
            },
            ledgerSummary: {
              totalCreditsPaise: ledger.total_credits_paise,
              totalDebitsPaise: ledger.total_debits_paise,
              variancePaise: varianceBig.toString(),
              isBalanced: varianceBig === 0n,
            },
            pythonAnalytics,
            definitions: {
              grossTransactionVolume: "Sum of completed funding and transfer transaction amounts in selected range.",
              netCustomerFlow: "Completed incoming funding minus completed refunds and completed reversals.",
              ledgerInvariant: "Total posted ledger credits must equal total posted ledger debits (variance 0 paise).",
            },
            dailyActivity: dailyRes.rows.map((row) => ({
              date: row.day,
              transactionCount: Number(row.transaction_count),
              completedCount: Number(row.completed_count),
              pendingCount: Number(row.pending_count),
              failedCount: Number(row.failed_count),
              volumePaise: row.volume_paise,
              fundingPaise: row.funding_paise,
              transferPaise: row.transfer_paise,
            })),
          },
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    "/customers",
    requireRoles("support_agent", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const query = opsCustomersQuerySchema.parse(req.query);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const values: unknown[] = [];
        const conditions: string[] = [`u.role = 'customer'`];
        if (query.search) {
          values.push(`%${query.search}%`);
          conditions.push(
            `(u.email ILIKE $${values.length} OR cp.full_name ILIKE $${values.length} OR w.wallet_code ILIKE $${values.length})`
          );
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
           WHERE ${conditions.join(" AND ")}
           ORDER BY u.created_at DESC
           LIMIT 50`,
          values
        );

        const includeBalances = req.user!.role === "operations_analyst" || req.user!.role === "finance_admin";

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
            balancePaise: includeBalances ? row.balance_paise ?? "0" : null,
            heldBalancePaise: includeBalances ? row.held_balance_paise ?? "0" : null,
            createdAt: row.created_at,
          })),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
