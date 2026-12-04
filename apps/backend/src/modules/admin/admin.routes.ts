import { Router } from "express";
import { z } from "zod";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const updateRoleSchema = z
  .object({
    role: z.enum(["customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin"]),
  })
  .strict();

const updateStatusSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const uuidParamSchema = z.string().uuid();

export function createAdminRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.get("/users", requireRoles("platform_admin"), async (req, res, next) => {
    try {
      const query = listQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const countRes = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM fincore.users`);
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const rowsRes = await pool.query<{
        id: string;
        email: string;
        role: string;
        is_active: boolean;
        mfa_enabled: boolean;
        full_name: string;
        wallet_code: string | null;
        created_at: string;
      }>(
        `SELECT u.id, u.email, u.role, u.is_active, u.mfa_enabled,
                COALESCE(cp.full_name, u.email) AS full_name,
                w.wallet_code, u.created_at
         FROM fincore.users u
         LEFT JOIN fincore.customer_profiles cp ON cp.user_id = u.id
         LEFT JOIN fincore.wallets w ON w.user_id = u.id
         ORDER BY u.created_at ASC
         LIMIT $1 OFFSET $2`,
        [query.limit, offset]
      );

      res.status(200).json({
        users: rowsRes.rows.map((row) => ({
          id: row.id,
          email: row.email,
          role: row.role,
          isActive: row.is_active,
          mfaEnabled: row.mfa_enabled,
          fullName: row.full_name,
          walletCode: row.wallet_code,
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

  router.patch("/users/:id/role", requireRoles("platform_admin"), async (req, res, next) => {
    try {
      const targetUserId = uuidParamSchema.parse(req.params.id);
      const parsed = updateRoleSchema.parse(req.body);

      if (targetUserId === req.user!.userId && parsed.role !== "platform_admin") {
        throw new AppError(400, "SELF_ROLE_DEMOTION", "Platform administrators cannot demote their own role");
      }

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query<{ id: string; role: string; is_active: boolean }>(
          `SELECT id, role, is_active FROM fincore.users WHERE id = $1 FOR UPDATE`,
          [targetUserId]
        );
        const prev = prevRes.rows[0];
        if (!prev) {
          throw new AppError(404, "USER_NOT_FOUND", "Target user not found");
        }

        if (prev.role === "platform_admin" && parsed.role !== "platform_admin" && prev.is_active) {
          const adminCountRes = await client.query<{ total: string }>(
            `SELECT COUNT(*)::text AS total FROM fincore.users WHERE role = 'platform_admin' AND is_active = TRUE`
          );
          if (Number(adminCountRes.rows[0]?.total ?? "0") <= 1) {
            throw new AppError(400, "LAST_ADMIN_PROTECTED", "Cannot demote the last active platform administrator");
          }
        }

        await client.query(`UPDATE fincore.users SET role = $2, updated_at = NOW() WHERE id = $1`, [
          targetUserId,
          parsed.role,
        ]);

        if (prev.role !== parsed.role) {
          await client.query(
            `UPDATE fincore.refresh_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE user_id = $1`,
            [targetUserId]
          );
        }

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_ROLE_UPDATED', 'user', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            targetUserId,
            JSON.stringify({ previousRole: prev.role, nextRole: parsed.role }),
            req.requestId ?? null,
          ]
        );

        return { id: targetUserId, previousRole: prev.role, role: parsed.role };
      });

      res.status(200).json({ user: updated });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/users/:id/status", requireRoles("platform_admin"), async (req, res, next) => {
    try {
      const targetUserId = uuidParamSchema.parse(req.params.id);
      const parsed = updateStatusSchema.parse(req.body);

      if (targetUserId === req.user!.userId && !parsed.isActive) {
        throw new AppError(400, "SELF_DEACTIVATION", "Platform administrators cannot deactivate themselves");
      }

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query<{ id: string; role: string; is_active: boolean }>(
          `SELECT id, role, is_active FROM fincore.users WHERE id = $1 FOR UPDATE`,
          [targetUserId]
        );
        const prev = prevRes.rows[0];
        if (!prev) {
          throw new AppError(404, "USER_NOT_FOUND", "Target user not found");
        }

        if (prev.role === "platform_admin" && prev.is_active && !parsed.isActive) {
          const adminCountRes = await client.query<{ total: string }>(
            `SELECT COUNT(*)::text AS total FROM fincore.users WHERE role = 'platform_admin' AND is_active = TRUE`
          );
          if (Number(adminCountRes.rows[0]?.total ?? "0") <= 1) {
            throw new AppError(400, "LAST_ADMIN_PROTECTED", "Cannot deactivate the last active platform administrator");
          }
        }

        await client.query(`UPDATE fincore.users SET is_active = $2, updated_at = NOW() WHERE id = $1`, [
          targetUserId,
          parsed.isActive,
        ]);

        if (!parsed.isActive) {
          await client.query(
            `UPDATE fincore.refresh_sessions
             SET revoked_at = COALESCE(revoked_at, NOW())
             WHERE user_id = $1`,
            [targetUserId]
          );
        }

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_STATUS_UPDATED', 'user', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            targetUserId,
            JSON.stringify({ isActive: parsed.isActive }),
            req.requestId ?? null,
          ]
        );

        return { id: targetUserId, isActive: parsed.isActive };
      });

      res.status(200).json({ user: updated });
    } catch (error) {
      next(error);
    }
  });

  router.get("/sessions", requireRoles("platform_admin"), async (req, res, next) => {
    try {
      const query = listQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const offset = (query.page - 1) * query.limit;
      const rowsRes = await pool.query<{
        id: string;
        user_id: string;
        email: string;
        role: string;
        expires_at: string;
        revoked_at: string | null;
        created_at: string;
      }>(
        `SELECT s.id, s.user_id, u.email, u.role, s.expires_at, s.revoked_at, s.created_at
         FROM fincore.refresh_sessions s
         JOIN fincore.users u ON u.id = s.user_id
         ORDER BY s.created_at DESC
         LIMIT $1 OFFSET $2`,
        [query.limit, offset]
      );

      res.status(200).json({
        sessions: rowsRes.rows.map((row) => ({
          id: row.id,
          userId: row.user_id,
          email: row.email,
          role: row.role,
          expiresAt: row.expires_at,
          revokedAt: row.revoked_at,
          isActive: row.revoked_at === null && new Date(row.expires_at).getTime() > Date.now(),
          createdAt: row.created_at,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/sessions/:id/revoke", requireRoles("platform_admin"), async (req, res, next) => {
    try {
      const sessionId = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const check = await pool.query<{ id: string }>(
        `UPDATE fincore.refresh_sessions
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE id = $1
         RETURNING id`,
        [sessionId]
      );
      if (!check.rows[0]) {
        throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
      }

      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'ADMIN_SESSION_REVOKED', 'refresh_session', $2, '{}'::jsonb, $3)`,
        [req.user!.userId, sessionId, req.requestId ?? null]
      );

      res.status(200).json({ revoked: true, sessionId });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/audit-logs",
    requireRoles("platform_admin"),
    async (req, res, next) => {
      try {
        const query = listQuerySchema.parse(req.query);
        const pool = getDatabasePool();
        if (!pool) {
          throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
        }

        const offset = (query.page - 1) * query.limit;
        const rowsRes = await pool.query<{
          id: string;
          actor_user_id: string | null;
          actor_email: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: unknown;
          request_id: string | null;
          created_at: string;
        }>(
          `SELECT a.id, a.actor_user_id, u.email AS actor_email, a.action, a.entity_type,
                  a.entity_id, a.metadata, a.request_id, a.created_at
           FROM fincore.audit_logs a
           LEFT JOIN fincore.users u ON u.id = a.actor_user_id
           ORDER BY a.created_at DESC
           LIMIT $1 OFFSET $2`,
          [query.limit, offset]
        );

        res.status(200).json({
          auditLogs: rowsRes.rows.map((row) => ({
            id: row.id,
            actorUserId: row.actor_user_id,
            actorEmail: row.actor_email,
            action: row.action,
            entityType: row.entity_type,
            entityId: row.entity_id,
            metadata: row.metadata,
            requestId: row.request_id,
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
