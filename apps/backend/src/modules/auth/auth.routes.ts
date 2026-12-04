import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type Request, type Response } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { env } from "../../config/env.js";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import type { UserRole } from "../../database/seed.js";
import {
  CSRF_COOKIE_NAME,
  hashSecretToken,
  REFRESH_COOKIE_NAME,
  requireAuth,
  requireCsrf,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rate-limit.js";
import { parseCookies } from "../../utils/cookies.js";
import { AppError } from "../../utils/errors.js";

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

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

const mfaToggleSchema = z
  .object({
    enable: z.boolean(),
    currentPassword: z.string().min(1).max(128),
  })
  .strict();

const mfaChallengeSchema = z
  .object({
    purpose: z.enum(["sensitive_action", "transaction_confirm"]).default("transaction_confirm"),
  })
  .strict();

const mfaVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    otpCode: z.string().trim().regex(/^\d{6}$/, "OTP code must be 6 digits"),
  })
  .strict();

const reauthSchema = z
  .object({
    password: z.string().min(1).max(128),
  })
  .strict();

const uuidParamSchema = z.string().uuid();

const authRateLimit = createRateLimiter({
  name: "auth",
  windowMs: 60_000,
  maxRequests: env.NODE_ENV === "test" ? 40 : 25,
  keyFn: (req) => `${req.ip ?? "local"}:${req.path}:${(req.body?.email as string | undefined) ?? ""}`,
});

const strictMfaRateLimit = createRateLimiter({
  name: "auth-mfa",
  windowMs: 60_000,
  maxRequests: 15,
  keyFn: (req) => `${req.ip ?? "local"}:${req.user?.userId ?? req.body?.challengeId ?? "anon"}`,
});

function setAuthCookies(
  res: Response,
  sessionToken: string,
  refreshToken: string,
  csrfToken: string
): void {
  const isProd = env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/api/v1/auth",
    maxAge: REFRESH_TTL_MS,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: REFRESH_TTL_MS,
  });
}

function clearAuthCookies(res: Response): void {
  const isProd = env.NODE_ENV === "production";
  res.clearCookie(SESSION_COOKIE_NAME, { httpOnly: true, sameSite: "lax", secure: isProd, path: "/" });
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/api/v1/auth",
  });
  res.clearCookie(CSRF_COOKIE_NAME, { httpOnly: false, sameSite: "lax", secure: isProd, path: "/" });
}

async function createRefreshSession(
  client: PoolClient,
  params: { userId: string; familyId?: string; req: Request }
): Promise<{ sessionId: string; rawRefreshToken: string }> {
  const rawRefreshToken = crypto.randomBytes(40).toString("hex");
  const tokenHash = hashSecretToken(rawRefreshToken);
  const familyId = params.familyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS).toISOString();

  const res = await client.query<{ id: string }>(
    `INSERT INTO fincore.refresh_sessions (
       user_id, family_id, token_hash, user_agent, ip_address, expires_at
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      params.userId,
      familyId,
      tokenHash,
      (params.req.header("user-agent") ?? "").slice(0, 240) || null,
      params.req.ip ?? null,
      expiresAt,
    ]
  );

  return { sessionId: res.rows[0].id, rawRefreshToken };
}

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/register", authRateLimit, async (req, res, next) => {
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
          `INSERT INTO fincore.users (email, password_hash, role, is_active, mfa_enabled)
           VALUES ($1, $2, 'customer', TRUE, FALSE)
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

        const session = await createRefreshSession(client, { userId: user.id, req });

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
          sessionId: session.sessionId,
          rawRefreshToken: session.rawRefreshToken,
        };
      });

      const sessionToken = signSessionToken({
        sub: created.userId,
        email: created.email,
        role: created.role,
        sid: created.sessionId,
      });
      const csrfToken = crypto.randomBytes(24).toString("hex");
      setAuthCookies(res, sessionToken, created.rawRefreshToken, csrfToken);

      res.status(201).json({
        user: {
          userId: created.userId,
          email: created.email,
          role: created.role,
          fullName: created.fullName,
          mfaEnabled: false,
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

  router.post("/login", authRateLimit, async (req, res, next) => {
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
        mfa_enabled: boolean;
        full_name: string;
      }>(
        `SELECT u.id, u.email, u.password_hash, u.role, u.is_active, u.mfa_enabled,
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
        await pool.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_LOGIN_FAILED', 'user', $1, $2::jsonb, $3)`,
          [user.id, JSON.stringify({ role: user.role }), req.requestId ?? null]
        );
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }

      if (user.mfa_enabled) {
        const otp = generateSixDigitOtp();
        const codeHash = hashSecretToken(otp);
        const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();

        const challengeRes = await pool.query<{ id: string }>(
          `INSERT INTO fincore.mfa_challenges (user_id, purpose, code_hash, expires_at)
           VALUES ($1, 'mfa_login', $2, $3)
           RETURNING id`,
          [user.id, codeHash, expiresAt]
        );

        await pool.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'MFA_CHALLENGE_ISSUED', 'user', $1, $2::jsonb, $3)`,
          [user.id, JSON.stringify({ purpose: "mfa_login", challengeId: challengeRes.rows[0].id }), req.requestId ?? null]
        );

        res.status(200).json({
          mfaRequired: true,
          simulatedMfa: true,
          challengeId: challengeRes.rows[0].id,
          expiresAt,
          simulatedOtpPreview: otp,
          message: "Simulated MFA verification required. Enter the one-time code to complete login.",
        });
        return;
      }

      const session = await withTransaction(async (client) => {
        const sess = await createRefreshSession(client, { userId: user.id, req });
        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_LOGIN', 'user', $1, $2::jsonb, $3)`,
          [user.id, JSON.stringify({ role: user.role, sessionId: sess.sessionId }), req.requestId ?? null]
        );
        return sess;
      });

      const sessionToken = signSessionToken({
        sub: user.id,
        email: user.email,
        role: user.role,
        sid: session.sessionId,
      });
      const csrfToken = crypto.randomBytes(24).toString("hex");
      setAuthCookies(res, sessionToken, session.rawRefreshToken, csrfToken);

      res.status(200).json({
        user: {
          userId: user.id,
          email: user.email,
          role: user.role,
          fullName: user.full_name,
          mfaEnabled: user.mfa_enabled,
        },
        csrfToken,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/mfa/toggle", requireAuth, requireCsrf, strictMfaRateLimit, async (req, res, next) => {
    try {
      const parsed = mfaToggleSchema.parse(req.body);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const userRes = await pool.query<{ password_hash: string }>(
        `SELECT password_hash FROM fincore.users WHERE id = $1`,
        [req.user!.userId]
      );
      if (!userRes.rows[0] || !(await bcrypt.compare(parsed.currentPassword, userRes.rows[0].password_hash))) {
        throw new AppError(401, "REAUTHENTICATION_FAILED", "Current password verification failed");
      }

      await pool.query(
        `UPDATE fincore.users SET mfa_enabled = $2, updated_at = NOW() WHERE id = $1`,
        [req.user!.userId, parsed.enable]
      );
      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, $2, 'user', $1, '{}'::jsonb, $3)`,
        [req.user!.userId, parsed.enable ? "MFA_ENABLED" : "MFA_DISABLED", req.requestId ?? null]
      );

      res.status(200).json({ simulatedMfa: true, mfaEnabled: parsed.enable });
    } catch (error) {
      next(error);
    }
  });

  router.post("/mfa/challenge", requireAuth, requireCsrf, strictMfaRateLimit, async (req, res, next) => {
    try {
      const parsed = mfaChallengeSchema.parse(req.body ?? {});
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const otp = generateSixDigitOtp();
      const codeHash = hashSecretToken(otp);
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();

      const resInsert = await pool.query<{ id: string }>(
        `INSERT INTO fincore.mfa_challenges (user_id, purpose, code_hash, expires_at)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [req.user!.userId, parsed.purpose, codeHash, expiresAt]
      );

      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'MFA_CHALLENGE_ISSUED', 'mfa_challenge', $2, $3::jsonb, $4)`,
        [req.user!.userId, resInsert.rows[0].id, JSON.stringify({ purpose: parsed.purpose }), req.requestId ?? null]
      );

      res.status(201).json({
        simulatedMfa: true,
        challengeId: resInsert.rows[0].id,
        purpose: parsed.purpose,
        expiresAt,
        simulatedOtpPreview: otp,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/mfa/verify", strictMfaRateLimit, async (req, res, next) => {
    try {
      const parsed = mfaVerifySchema.parse(req.body);
      const result = await withTransaction(async (client) => {
        const chalRes = await client.query<{
          id: string;
          user_id: string;
          purpose: "mfa_login" | "sensitive_action" | "transaction_confirm";
          code_hash: string;
          attempts: number;
          max_attempts: number;
          expires_at: string;
          verified_at: string | null;
        }>(
          `SELECT id, user_id, purpose, code_hash, attempts, max_attempts, expires_at, verified_at
           FROM fincore.mfa_challenges
           WHERE id = $1
           FOR UPDATE`,
          [parsed.challengeId]
        );

        const chal = chalRes.rows[0];
        if (!chal) {
          throw new AppError(404, "CHALLENGE_NOT_FOUND", "MFA challenge not found");
        }
        if (chal.verified_at) {
          throw new AppError(409, "CHALLENGE_ALREADY_USED", "MFA challenge has already been verified");
        }
        if (new Date(chal.expires_at).getTime() <= Date.now()) {
          throw new AppError(400, "CHALLENGE_EXPIRED", "MFA challenge has expired");
        }
        if (chal.attempts >= chal.max_attempts) {
          throw new AppError(429, "CHALLENGE_LOCKED", "Maximum MFA verification attempts exceeded");
        }

        const candidateHash = hashSecretToken(parsed.otpCode);
        if (candidateHash !== chal.code_hash) {
          await client.query(
            `UPDATE fincore.mfa_challenges SET attempts = attempts + 1 WHERE id = $1`,
            [chal.id]
          );
          throw new AppError(401, "INVALID_MFA_CODE", "Invalid simulated MFA verification code");
        }

        const rawActionToken = crypto.randomBytes(24).toString("hex");
        const actionTokenHash = chal.purpose === "mfa_login" ? null : hashSecretToken(rawActionToken);

        await client.query(
          `UPDATE fincore.mfa_challenges
           SET verified_at = NOW(), action_token_hash = $2
           WHERE id = $1`,
          [chal.id, actionTokenHash]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'MFA_VERIFIED', 'mfa_challenge', $2, $3::jsonb, $4)`,
          [chal.user_id, chal.id, JSON.stringify({ purpose: chal.purpose }), req.requestId ?? null]
        );

        if (chal.purpose === "mfa_login") {
          const userRes = await client.query<{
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
            [chal.user_id]
          );
          const user = userRes.rows[0];
          if (!user || !user.is_active) {
            throw new AppError(401, "INVALID_CREDENTIALS", "User account inactive");
          }
          const session = await createRefreshSession(client, { userId: user.id, req });
          return {
            purpose: chal.purpose,
            user,
            session,
            rawActionToken: null,
          };
        }

        return {
          purpose: chal.purpose,
          user: null,
          session: null,
          rawActionToken,
        };
      });

      if (result.purpose === "mfa_login" && result.user && result.session) {
        const sessionToken = signSessionToken({
          sub: result.user.id,
          email: result.user.email,
          role: result.user.role,
          sid: result.session.sessionId,
        });
        const csrfToken = crypto.randomBytes(24).toString("hex");
        setAuthCookies(res, sessionToken, result.session.rawRefreshToken, csrfToken);

        res.status(200).json({
          simulatedMfa: true,
          verified: true,
          user: {
            userId: result.user.id,
            email: result.user.email,
            role: result.user.role,
            fullName: result.user.full_name,
            mfaEnabled: result.user.mfa_enabled,
          },
          csrfToken,
        });
        return;
      }

      res.status(200).json({
        simulatedMfa: true,
        verified: true,
        purpose: result.purpose,
        actionToken: result.rawActionToken,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/reauthenticate", requireAuth, requireCsrf, strictMfaRateLimit, async (req, res, next) => {
    try {
      const parsed = reauthSchema.parse(req.body);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const userRes = await pool.query<{ password_hash: string }>(
        `SELECT password_hash FROM fincore.users WHERE id = $1`,
        [req.user!.userId]
      );
      if (!userRes.rows[0] || !(await bcrypt.compare(parsed.password, userRes.rows[0].password_hash))) {
        throw new AppError(401, "REAUTHENTICATION_FAILED", "Password verification failed");
      }

      const rawActionToken = crypto.randomBytes(24).toString("hex");
      const tokenHash = hashSecretToken(rawActionToken);
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();

      await pool.query(
        `INSERT INTO fincore.mfa_challenges (
           user_id, purpose, code_hash, action_token_hash, verified_at, expires_at
         )
         VALUES ($1, 'sensitive_action', $2, $2, NOW(), $3)`,
        [req.user!.userId, tokenHash, expiresAt]
      );

      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'SENSITIVE_ACTION_REAUTHENTICATED', 'user', $1, '{}'::jsonb, $2)`,
        [req.user!.userId, req.requestId ?? null]
      );

      res.status(200).json({
        reauthenticated: true,
        reauthToken: rawActionToken,
        expiresAt,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/refresh", requireCsrf, async (req, res, next) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawRefresh = cookies[REFRESH_COOKIE_NAME];
      if (!rawRefresh) {
        throw new AppError(401, "REFRESH_MISSING", "Refresh session token missing");
      }

      const tokenHash = hashSecretToken(rawRefresh);
      const rotated = await withTransaction(async (client) => {
        const existingRes = await client.query<{
          id: string;
          user_id: string;
          family_id: string;
          expires_at: string;
          revoked_at: string | null;
        }>(
          `SELECT id, user_id, family_id, expires_at, revoked_at
           FROM fincore.refresh_sessions
           WHERE token_hash = $1
           FOR UPDATE`,
          [tokenHash]
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(401, "INVALID_REFRESH", "Invalid refresh token");
        }

        if (existing.revoked_at !== null) {
          // Reuse detection: revoke entire token family and commit before rejecting
          await client.query(
            `UPDATE fincore.refresh_sessions
             SET revoked_at = COALESCE(revoked_at, NOW())
             WHERE family_id = $1`,
            [existing.family_id]
          );
          await client.query(
            `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
             VALUES ($1, 'REFRESH_REUSE_REVOKED', 'refresh_session', $2, $3::jsonb, $4)`,
            [existing.user_id, existing.id, JSON.stringify({ familyId: existing.family_id }), req.requestId ?? null]
          );
          return { reuseDetected: true as const };
        }

        if (new Date(existing.expires_at).getTime() <= Date.now()) {
          await client.query(`UPDATE fincore.refresh_sessions SET revoked_at = NOW() WHERE id = $1`, [
            existing.id,
          ]);
          return { expired: true as const };
        }

        const userRes = await client.query<{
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
          [existing.user_id]
        );
        const user = userRes.rows[0];
        if (!user || !user.is_active) {
          throw new AppError(401, "UNAUTHORIZED", "User inactive");
        }

        const nextSession = await createRefreshSession(client, {
          userId: user.id,
          familyId: existing.family_id,
          req,
        });

        await client.query(
          `UPDATE fincore.refresh_sessions
           SET revoked_at = NOW(), replaced_by_session_id = $2
           WHERE id = $1`,
          [existing.id, nextSession.sessionId]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'SESSION_REFRESHED', 'refresh_session', $2, $3::jsonb, $4)`,
          [user.id, nextSession.sessionId, JSON.stringify({ replacedSessionId: existing.id }), req.requestId ?? null]
        );

        return { reuseDetected: false as const, expired: false as const, user, nextSession };
      });

      if (rotated.reuseDetected) {
        clearAuthCookies(res);
        throw new AppError(401, "REFRESH_TOKEN_REUSED", "Refresh token reuse detected; session family revoked");
      }
      if (rotated.expired) {
        clearAuthCookies(res);
        throw new AppError(401, "REFRESH_EXPIRED", "Refresh session has expired");
      }

      const sessionToken = signSessionToken({
        sub: rotated.user.id,
        email: rotated.user.email,
        role: rotated.user.role,
        sid: rotated.nextSession.sessionId,
      });
      const csrfToken = crypto.randomBytes(24).toString("hex");
      setAuthCookies(res, sessionToken, rotated.nextSession.rawRefreshToken, csrfToken);

      res.status(200).json({
        user: {
          userId: rotated.user.id,
          email: rotated.user.email,
          role: rotated.user.role,
          fullName: rotated.user.full_name,
          mfaEnabled: rotated.user.mfa_enabled,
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
        if (req.user.sessionId) {
          await pool.query(
            `UPDATE fincore.refresh_sessions
             SET revoked_at = COALESCE(revoked_at, NOW())
             WHERE id = $1 AND user_id = $2`,
            [req.user.sessionId, req.user.userId]
          );
        }
        await pool.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'USER_LOGOUT', 'user', $1, $2::jsonb, $3)`,
          [req.user.userId, JSON.stringify({ sessionId: req.user.sessionId ?? null }), req.requestId ?? null]
        );
      }
      clearAuthCookies(res);
      res.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.get("/sessions", requireAuth, async (req, res, next) => {
    try {
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const rowsRes = await pool.query<{
        id: string;
        family_id: string;
        user_agent: string | null;
        ip_address: string | null;
        expires_at: string;
        revoked_at: string | null;
        created_at: string;
      }>(
        `SELECT id, family_id, user_agent, ip_address, expires_at, revoked_at, created_at
         FROM fincore.refresh_sessions
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 25`,
        [req.user!.userId]
      );

      res.status(200).json({
        sessions: rowsRes.rows.map((row) => ({
          id: row.id,
          familyId: row.family_id,
          userAgent: row.user_agent,
          ipAddress: row.ip_address,
          expiresAt: row.expires_at,
          revokedAt: row.revoked_at,
          isCurrent: row.id === req.user!.sessionId,
          isActive: row.revoked_at === null && new Date(row.expires_at).getTime() > Date.now(),
          createdAt: row.created_at,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/sessions/:id/revoke", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const checkRes = await pool.query<{ id: string; user_id: string; revoked_at: string | null }>(
        `SELECT id, user_id, revoked_at FROM fincore.refresh_sessions WHERE id = $1`,
        [id]
      );
      const row = checkRes.rows[0];
      if (!row) {
        throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
      }
      if (row.user_id !== req.user!.userId) {
        throw new AppError(403, "FORBIDDEN", "You can only revoke your own sessions");
      }

      await pool.query(
        `UPDATE fincore.refresh_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1`,
        [id]
      );
      await pool.query(
        `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
         VALUES ($1, 'SESSION_REVOKED', 'refresh_session', $2, '{}'::jsonb, $3)`,
        [req.user!.userId, id, req.requestId ?? null]
      );

      res.status(200).json({ revoked: true, sessionId: id });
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
        maxAge: REFRESH_TTL_MS,
      });
    }

    res.status(200).json({
      user: req.user,
      csrfToken,
    });
  });

  return router;
}
