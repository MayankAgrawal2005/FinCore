import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import type { UserRole } from "../../database/seed.js";
import {
  CSRF_COOKIE_NAME,
  requireAuth,
  requireCsrf,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "../../middleware/auth.js";
import { parseCookies } from "../../utils/cookies.js";
import { AppError } from "../../utils/errors.js";

const registerSchema = z
  .object({
    email: z.string().trim().email().max(255),
    password: z.string().min(8).max(128),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(30).optional(),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().email().max(255),
    password: z.string().min(1).max(128),
  })
  .strict();

function setAuthCookies(res: Response, sessionToken: string, csrfToken: string): void {
  const isProd = env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 60 * 1000,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 60 * 1000,
  });
}

function clearAuthCookies(res: Response): void {
  const isProd = env.NODE_ENV === "production";
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
  });
}

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/register", async (req, res, next) => {
    try {
      const parsed = registerSchema.parse(req.body);
      const normalizedEmail = parsed.email.toLowerCase();
      const passwordHash = await bcrypt.hash(parsed.password, 10);

      const created = await withTransaction(async (client) => {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM fincore.users WHERE email = $1`,
          [normalizedEmail]
        );
        if (existing.rows[0]) {
          throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
        }

        const userRes = await client.query<{ id: string; email: string; role: UserRole }>(
          `INSERT INTO fincore.users (email, password_hash, role, is_active)
           VALUES ($1, $2, 'customer', TRUE)
           RETURNING id, email, role`,
          [normalizedEmail, passwordHash]
        );
        const user = userRes.rows[0];

        await client.query(
          `INSERT INTO fincore.customer_profiles (user_id, full_name, phone, kyc_status)
           VALUES ($1, $2, $3, 'simulated_verified')`,
          [user.id, parsed.fullName, parsed.phone ?? null]
        );

        const accountRes = await client.query<{ id: string }>(
          `INSERT INTO fincore.accounts (account_type, normal_balance, currency, balance_paise)
           VALUES ('customer_wallet', 'credit', 'INR', 0)
           RETURNING id`
        );

        const walletCode = `FCW-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        const walletRes = await client.query<{ id: string; wallet_code: string }>(
          `INSERT INTO fincore.wallets (user_id, account_id, wallet_code, currency, status)
           VALUES ($1, $2, $3, 'INR', 'active')
           RETURNING id, wallet_code`,
          [user.id, accountRes.rows[0].id, walletCode]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_REGISTERED', 'user', $1, $2::jsonb, $3)`,
          [user.id, JSON.stringify({ role: "customer", walletCode }), req.requestId ?? null]
        );

        return {
          userId: user.id,
          email: user.email,
          role: user.role,
          fullName: parsed.fullName,
          walletId: walletRes.rows[0].id,
          walletCode: walletRes.rows[0].wallet_code,
        };
      });

      const sessionToken = signSessionToken({
        sub: created.userId,
        email: created.email,
        role: created.role,
      });
      const csrfToken = crypto.randomBytes(24).toString("hex");
      setAuthCookies(res, sessionToken, csrfToken);

      res.status(201).json({
        user: {
          userId: created.userId,
          email: created.email,
          role: created.role,
          fullName: created.fullName,
        },
        wallet: {
          id: created.walletId,
          walletCode: created.walletCode,
          currency: "INR",
          balancePaise: "0",
        },
        csrfToken,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginSchema.parse(req.body);
      const normalizedEmail = parsed.email.toLowerCase();

      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const result = await pool.query<{
        id: string;
        email: string;
        password_hash: string;
        role: UserRole;
        is_active: boolean;
        full_name: string;
      }>(
        `SELECT u.id, u.email, u.password_hash, u.role, u.is_active,
                COALESCE(cp.full_name, u.email) AS full_name
         FROM fincore.users u
         LEFT JOIN fincore.customer_profiles cp ON cp.user_id = u.id
         WHERE u.email = $1`,
        [normalizedEmail]
      );

      const user = result.rows[0];
      if (!user || !user.is_active) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }

      const validPassword = await bcrypt.compare(parsed.password, user.password_hash);
      if (!validPassword) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }

      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'USER_LOGIN', 'user', $1, $2::jsonb, $3)`,
        [user.id, JSON.stringify({ role: user.role }), req.requestId ?? null]
      );

      const sessionToken = signSessionToken({
        sub: user.id,
        email: user.email,
        role: user.role,
      });
      const csrfToken = crypto.randomBytes(24).toString("hex");
      setAuthCookies(res, sessionToken, csrfToken);

      res.status(200).json({
        user: {
          userId: user.id,
          email: user.email,
          role: user.role,
          fullName: user.full_name,
        },
        csrfToken,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (pool && req.user) {
        await pool.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_LOGOUT', 'user', $1, '{}'::jsonb, $2)`,
          [req.user.userId, req.requestId ?? null]
        );
      }
      clearAuthCookies(res);
      res.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.get("/me", requireAuth, (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    let csrfToken = cookies[CSRF_COOKIE_NAME];
    if (!csrfToken) {
      csrfToken = crypto.randomBytes(24).toString("hex");
      res.cookie(CSRF_COOKIE_NAME, csrfToken, {
        httpOnly: false,
        sameSite: "lax",
        secure: env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 1000,
      });
    }

    res.status(200).json({
      user: req.user,
      csrfToken,
    });
  });

  return router;
}
