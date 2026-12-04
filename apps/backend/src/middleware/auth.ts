import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { getDatabasePool } from "../database/pool.js";
import type { UserRole } from "../database/seed.js";
import { parseCookies } from "../utils/cookies.js";
import { AppError } from "../utils/errors.js";

export const SESSION_COOKIE_NAME = "fincore_session";
export const REFRESH_COOKIE_NAME = "fincore_refresh";
export const CSRF_COOKIE_NAME = "fincore_csrf";

export const STAFF_ROLES: readonly UserRole[] = [
  "support_agent",
  "operations_analyst",
  "finance_admin",
  "platform_admin",
] as const;

export interface AuthenticatedUser {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
  sessionId?: string;
  mfaEnabled?: boolean;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthenticatedUser;
  }
}

interface SessionTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  sid?: string;
}

export function getJwtAccessSecret(): string {
  const secret = env.JWT_ACCESS_SECRET ?? process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < 32) {
    throw new AppError(500, "AUTH_CONFIG_ERROR", "JWT_ACCESS_SECRET is not configured");
  }
  return secret;
}

export function signSessionToken(payload: SessionTokenPayload): string {
  const secret = getJwtAccessSecret();
  return jwt.sign(payload, secret, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions["expiresIn"],
    issuer: "fincore-api",
    audience: "fincore-client",
  });
}

export function hashSecretToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function verifyAndConsumeSensitiveToken(params: {
  userId: string;
  rawToken: string;
  allowedPurposes: readonly ("sensitive_action" | "transaction_confirm" | "mfa_login")[];
}): Promise<boolean> {
  const pool = getDatabasePool();
  if (!pool) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
  }
  const tokenHash = hashSecretToken(params.rawToken.trim());
  const updateRes = await pool.query<{ id: string }>(
    `UPDATE fincore.mfa_challenges
     SET consumed_at = NOW()
     WHERE user_id = $1
       AND action_token_hash = $2
       AND purpose = ANY($3::text[])
       AND verified_at IS NOT NULL
       AND consumed_at IS NULL
       AND expires_at > NOW()
     RETURNING id`,
    [params.userId, tokenHash, params.allowedPurposes]
  );
  return Boolean(updateRes.rows[0]);
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }

    const secret = getJwtAccessSecret();
    let decoded: SessionTokenPayload;
    try {
      decoded = jwt.verify(token, secret, {
        issuer: "fincore-api",
        audience: "fincore-client",
      }) as SessionTokenPayload;
    } catch {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or expired session");
    }

    const pool = getDatabasePool();
    if (!pool) {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
    }

    const userRes = await pool.query<{
      id: string;
      email: string;
      role: UserRole;
      is_active: boolean;
      mfa_enabled: boolean;
      full_name: string;
    }>(
      `SELECT u.id, u.email, u.role, u.is_active, u.mfa_enabled,
              COALESCE(cp.full_name, u.email) AS full_name
       FROM fincore.users u
       LEFT JOIN fincore.customer_profiles cp ON cp.user_id = u.id
       WHERE u.id = $1`,
      [decoded.sub]
    );

    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      throw new AppError(401, "UNAUTHORIZED", "Session user is invalid or inactive");
    }

    if (decoded.sid) {
      const sessRes = await pool.query<{ revoked_at: string | null; expires_at: string }>(
        `SELECT revoked_at, expires_at
         FROM fincore.refresh_sessions
         WHERE id = $1 AND user_id = $2`,
        [decoded.sid, user.id]
      );
      const sess = sessRes.rows[0];
      if (!sess || sess.revoked_at !== null || new Date(sess.expires_at).getTime() <= Date.now()) {
        throw new AppError(401, "SESSION_REVOKED", "Session has been revoked or expired");
      }
    }

    req.user = {
      userId: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
      sessionId: decoded.sid,
      mfaEnabled: user.mfa_enabled,
    };

    next();
  } catch (error) {
    next(error);
  }
}

export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const csrfCookie = cookies[CSRF_COOKIE_NAME];
  const csrfHeader = req.header("x-csrf-token");

  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
    next(new AppError(403, "CSRF_INVALID", "Missing or invalid CSRF token"));
    return;
  }

  next();
}

export type Permission =
  | "wallet:own"
  | "disputes:view"
  | "disputes:manage"
  | "customers:lookup"
  | "transactions:monitor"
  | "risk_alerts:manage"
  | "refunds:view"
  | "refunds:execute"
  | "reversals:view"
  | "reversals:execute"
  | "holds:view"
  | "holds:manage"
  | "settlements:view"
  | "settlements:manage"
  | "reconciliation:view"
  | "reports:view"
  | "operations:audit_logs"
  | "disputes:activity"
  | "admin:users"
  | "admin:sessions"
  | "admin:audit_logs"
  | "calculations:simulate";

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  customer: ["wallet:own", "calculations:simulate"],
  support_agent: ["disputes:view", "disputes:manage", "customers:lookup", "transactions:monitor", "disputes:activity"],
  operations_analyst: [
    "disputes:view",
    "customers:lookup",
    "transactions:monitor",
    "risk_alerts:manage",
    "refunds:view",
    "reversals:view",
    "holds:view",
    "settlements:view",
    "reconciliation:view",
    "reports:view",
    "operations:audit_logs",
    "disputes:activity",
    "calculations:simulate",
  ],
  finance_admin: [
    "disputes:view",
    "customers:lookup",
    "transactions:monitor",
    "risk_alerts:manage",
    "refunds:view",
    "refunds:execute",
    "reversals:view",
    "reversals:execute",
    "holds:view",
    "holds:manage",
    "settlements:view",
    "settlements:manage",
    "reconciliation:view",
    "reports:view",
    "operations:audit_logs",
    "disputes:activity",
    "calculations:simulate",
  ],
  platform_admin: ["admin:users", "admin:sessions", "admin:audit_logs"],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function requireRoles(...allowedRoles: readonly UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, "FORBIDDEN", "You do not have permission to access this resource"));
      return;
    }
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }
    if (!hasPermission(req.user.role, permission)) {
      next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action"));
      return;
    }
    next();
  };
}
