import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { getDatabasePool } from "../database/pool.js";
import type { UserRole } from "../database/seed.js";
import { parseCookies } from "../utils/cookies.js";
import { AppError } from "../utils/errors.js";

export const SESSION_COOKIE_NAME = "fincore_session";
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
      full_name: string;
    }>(
      `SELECT u.id, u.email, u.role, u.is_active, COALESCE(cp.full_name, u.email) AS full_name
       FROM fincore.users u
       LEFT JOIN fincore.customer_profiles cp ON cp.user_id = u.id
       WHERE u.id = $1`,
      [decoded.sub]
    );

    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      throw new AppError(401, "UNAUTHORIZED", "Session user is invalid or inactive");
    }

    req.user = {
      userId: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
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
