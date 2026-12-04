import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { getDatabasePool, withTransaction } from "../../database/pool.js";
import { requireAuth, requireCsrf, requireRoles, STAFF_ROLES } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { parsePositivePaise } from "../../utils/money.js";
import {
  createRazorpayTestOrder,
  getRazorpayConfig,
  reconcileProviderPayments,
  recordPaymentIntentFailure,
  verifyAndSettleRazorpayCheckout,
} from "../payments/payments.service.js";

const createPaymentIntentSchema = z
  .object({
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
    currency: z.literal("INR").default("INR"),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();

const verifyRazorpayCheckoutSchema = z
  .object({
    razorpay_order_id: z.string().trim().min(5).max(120),
    razorpay_payment_id: z.string().trim().min(5).max(120),
    razorpay_signature: z.string().trim().min(16).max(256),
  })
  .strict();

const failIntentSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
    providerPaymentId: z.string().trim().max(120).optional(),
  })
  .strict();

const listPaymentIntentsQuerySchema = z.object({
  status: z.enum(["pending", "processing", "succeeded", "failed", "cancelled"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

const uuidParamSchema = z.string().uuid();

const CANCELLABLE_INTENT_STATES = new Set(["pending", "processing"]);

export function createPaymentIntentsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post("/", async (req, res, next) => {
    try {
      const parsed = createPaymentIntentSchema.parse(req.body);
      const amount = parsePositivePaise(parsed.amountPaise);
      const trimmedKey = parsed.idempotencyKey.trim();
      const rpConfig = getRazorpayConfig();

      const result = await withTransaction(async (client) => {
        const walletRes = await client.query<{ id: string; wallet_code: string; status: string }>(
          `SELECT id, wallet_code, status FROM fincore.wallets WHERE user_id = $1`,
          [req.user!.userId]
        );
        const wallet = walletRes.rows[0];
        if (!wallet) {
          throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found for authenticated user");
        }
        if (wallet.status !== "active") {
          throw new AppError(400, "WALLET_INACTIVE", "Wallet is not active");
        }

        const fingerprint = crypto
          .createHash("sha256")
          .update(
            JSON.stringify({
              walletId: wallet.id,
              amountPaise: amount.toString(),
              currency: parsed.currency,
            })
          )
          .digest("hex");

        const existingRes = await client.query<{
          id: string;
          reference: string;
          amount_paise: string;
          currency: string;
          status: string;
          provider: string;
          provider_reference: string | null;
          request_fingerprint: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, reference, amount_paise::text, currency, status, provider,
                  provider_reference, request_fingerprint, created_at, updated_at
           FROM fincore.payment_intents
           WHERE customer_id = $1 AND idempotency_key = $2`,
          [req.user!.userId, trimmedKey]
        );

        if (existingRes.rows[0]) {
          const existing = existingRes.rows[0];
          if (existing.request_fingerprint !== fingerprint) {
            throw new AppError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key was already used with different payment intent parameters"
            );
          }

          return {
            idempotentReplay: true,
            paymentIntent: {
              id: existing.id,
              reference: existing.reference,
              walletId: wallet.id,
              walletCode: wallet.wallet_code,
              amountPaise: existing.amount_paise,
              currency: existing.currency,
              status: existing.status,
              provider: existing.provider,
              providerReference: existing.provider_reference,
              createdAt: existing.created_at,
              updatedAt: existing.updated_at,
            },
            razorpayOrder:
              existing.provider_reference && rpConfig.isConfigured && rpConfig.keyId
                ? {
                    orderId: existing.provider_reference,
                    amountPaise: existing.amount_paise,
                    currency: "INR" as const,
                    keyId: rpConfig.keyId,
                  }
                : null,
          };
        }

        const reference = `PI-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        const providerLabel = rpConfig.isConfigured ? "razorpay_test" : "razorpay_sandbox_pending";
        const inserted = await client.query<{ id: string; created_at: string; updated_at: string }>(
          `INSERT INTO fincore.payment_intents (
             reference, customer_id, wallet_id, amount_paise, currency, status,
             provider, idempotency_key, request_fingerprint
           )
           VALUES ($1, $2, $3, $4::bigint, 'INR', 'pending', $5, $6, $7)
           RETURNING id, created_at, updated_at`,
          [reference, req.user!.userId, wallet.id, amount.toString(), providerLabel, trimmedKey, fingerprint]
        );

        const intentId = inserted.rows[0].id;
        let providerRef: string | null = null;
        if (rpConfig.isConfigured) {
          const order = await createRazorpayTestOrder({
            amountPaise: amount.toString(),
            receipt: reference,
            paymentIntentId: intentId,
            walletCode: wallet.wallet_code,
          });
          providerRef = order.id;
          await client.query(
            `UPDATE fincore.payment_intents SET provider_reference = $2, updated_at = NOW() WHERE id = $1`,
            [intentId, providerRef]
          );
        }

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'PAYMENT_INTENT_CREATED', 'payment_intent', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            intentId,
            JSON.stringify({
              reference,
              amountPaise: amount.toString(),
              currency: "INR",
              provider: providerLabel,
              providerReference: providerRef,
            }),
            req.requestId ?? null,
          ]
        );

        return {
          idempotentReplay: false,
          paymentIntent: {
            id: intentId,
            reference,
            walletId: wallet.id,
            walletCode: wallet.wallet_code,
            amountPaise: amount.toString(),
            currency: "INR",
            status: "pending",
            provider: providerLabel,
            providerReference: providerRef,
            createdAt: inserted.rows[0].created_at,
            updatedAt: inserted.rows[0].updated_at,
          },
          razorpayOrder:
            providerRef && rpConfig.keyId
              ? {
                  orderId: providerRef,
                  amountPaise: amount.toString(),
                  currency: "INR" as const,
                  keyId: rpConfig.keyId,
                }
              : null,
        };
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        activeProvider: rpConfig.isConfigured ? "razorpay" : rpConfig.provider,
        providerIntegrationPending: !rpConfig.isConfigured,
        idempotentReplay: result.idempotentReplay,
        paymentIntent: result.paymentIntent,
        razorpayOrder: result.razorpayOrder,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/", async (req, res, next) => {
    try {
      const query = listPaymentIntentsQuerySchema.parse(req.query);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const values: unknown[] = [];
      const conditions: string[] = [];

      if (!isStaff) {
        values.push(req.user!.userId);
        conditions.push(`pi.customer_id = $${values.length}`);
      }
      if (query.status) {
        values.push(query.status);
        conditions.push(`pi.status = $${values.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM fincore.payment_intents pi ${whereClause}`,
        values
      );
      const total = Number(countRes.rows[0]?.total ?? "0");
      const offset = (query.page - 1) * query.limit;

      const rowsRes = await pool.query<{
        id: string;
        reference: string;
        wallet_id: string;
        wallet_code: string;
        amount_paise: string;
        currency: string;
        status: string;
        provider: string;
        provider_reference: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT pi.id, pi.reference, pi.wallet_id, w.wallet_code, pi.amount_paise::text,
                pi.currency, pi.status, pi.provider, pi.provider_reference, pi.created_at, pi.updated_at
         FROM fincore.payment_intents pi
         JOIN fincore.wallets w ON w.id = pi.wallet_id
         ${whereClause}
         ORDER BY pi.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.limit, offset]
      );

      const rpConfig = getRazorpayConfig();
      res.status(200).json({
        simulatedPlatform: true,
        activeProvider: rpConfig.isConfigured ? "razorpay" : rpConfig.provider,
        razorpayKeyId: rpConfig.isConfigured ? rpConfig.keyId : null,
        providerIntegrationPending: !rpConfig.isConfigured,
        paymentIntents: rowsRes.rows.map((row) => ({
          id: row.id,
          reference: row.reference,
          walletId: row.wallet_id,
          walletCode: row.wallet_code,
          amountPaise: row.amount_paise,
          currency: row.currency,
          status: row.status,
          provider: row.provider,
          providerReference: row.provider_reference,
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

  router.get(
    "/reconcile",
    requireRoles("operations_analyst", "finance_admin", "platform_admin"),
    async (_req, res, next) => {
      try {
        const result = await reconcileProviderPayments();
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get("/:id", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const pool = getDatabasePool();
      if (!pool) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
      }

      const isStaff = STAFF_ROLES.includes(req.user!.role);
      const result = await pool.query<{
        id: string;
        customer_id: string;
        reference: string;
        wallet_id: string;
        wallet_code: string;
        amount_paise: string;
        currency: string;
        status: string;
        provider: string;
        provider_reference: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT pi.id, pi.customer_id, pi.reference, pi.wallet_id, w.wallet_code, pi.amount_paise::text,
                pi.currency, pi.status, pi.provider, pi.provider_reference, pi.created_at, pi.updated_at
         FROM fincore.payment_intents pi
         JOIN fincore.wallets w ON w.id = pi.wallet_id
         WHERE pi.id = $1`,
        [id]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, "PAYMENT_INTENT_NOT_FOUND", "Payment intent not found");
      }
      if (!isStaff && row.customer_id !== req.user!.userId) {
        throw new AppError(403, "FORBIDDEN", "You do not have access to this payment intent");
      }

      const rpConfig = getRazorpayConfig();
      res.status(200).json({
        simulatedPlatform: true,
        activeProvider: rpConfig.isConfigured ? "razorpay" : rpConfig.provider,
        razorpayKeyId: rpConfig.isConfigured ? rpConfig.keyId : null,
        providerIntegrationPending: !rpConfig.isConfigured,
        paymentIntent: {
          id: row.id,
          reference: row.reference,
          walletId: row.wallet_id,
          walletCode: row.wallet_code,
          amountPaise: row.amount_paise,
          currency: row.currency,
          status: row.status,
          provider: row.provider,
          providerReference: row.provider_reference,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/cancel", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);

      const updated = await withTransaction(async (client) => {
        const existingRes = await client.query<{
          id: string;
          customer_id: string;
          reference: string;
          wallet_id: string;
          amount_paise: string;
          currency: string;
          status: string;
          provider: string;
          created_at: string;
        }>(
          `SELECT id, customer_id, reference, wallet_id, amount_paise::text, currency, status, provider, created_at
           FROM fincore.payment_intents
           WHERE id = $1
           FOR UPDATE`,
          [id]
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "PAYMENT_INTENT_NOT_FOUND", "Payment intent not found");
        }
        if (existing.customer_id !== req.user!.userId) {
          throw new AppError(403, "FORBIDDEN", "You can only cancel your own payment intents");
        }

        if (!CANCELLABLE_INTENT_STATES.has(existing.status)) {
          throw new AppError(
            409,
            "INVALID_PAYMENT_INTENT_TRANSITION",
            `Cannot cancel payment intent in '${existing.status}' status`
          );
        }

        const updateRes = await client.query<{ updated_at: string }>(
          `UPDATE fincore.payment_intents
           SET status = 'cancelled', updated_at = NOW()
           WHERE id = $1
           RETURNING updated_at`,
          [id]
        );

        await client.query(
          `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
           VALUES ($1, 'PAYMENT_INTENT_CANCELLED', 'payment_intent', $2, $3::jsonb, $4)`,
          [
            req.user!.userId,
            id,
            JSON.stringify({ reference: existing.reference, previousStatus: existing.status }),
            req.requestId ?? null,
          ]
        );

        return {
          id: existing.id,
          reference: existing.reference,
          walletId: existing.wallet_id,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          status: "cancelled",
          provider: existing.provider,
          createdAt: existing.created_at,
          updatedAt: updateRes.rows[0].updated_at,
        };
      });

      res.status(200).json({
        simulatedPlatform: true,
        paymentIntent: updated,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/razorpay/verify", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const parsed = verifyRazorpayCheckoutSchema.parse(req.body);
      const result = await verifyAndSettleRazorpayCheckout({
        paymentIntentId: id,
        userId: req.user!.userId,
        razorpayOrderId: parsed.razorpay_order_id,
        razorpayPaymentId: parsed.razorpay_payment_id,
        razorpaySignature: parsed.razorpay_signature,
        requestId: req.requestId,
      });
      res.status(200).json({
        simulatedPlatform: true,
        ...result,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/fail", async (req, res, next) => {
    try {
      const id = uuidParamSchema.parse(req.params.id);
      const parsed = failIntentSchema.parse(req.body ?? {});
      const updated = await recordPaymentIntentFailure({
        paymentIntentId: id,
        userId: req.user!.userId,
        reason: parsed.reason,
        providerPaymentId: parsed.providerPaymentId,
        requestId: req.requestId,
      });
      res.status(200).json({
        simulatedPlatform: true,
        paymentIntent: updated,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
