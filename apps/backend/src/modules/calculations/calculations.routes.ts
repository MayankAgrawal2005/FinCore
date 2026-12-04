import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { requireAuth, requireCsrf, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const feeReqSchema = z
  .object({
    amountPaise: z.number().int().positive(),
    feeBps: z.string().trim().regex(/^\d+(\.\d{1,4})?$/).default("100"),
    fixedFeePaise: z.number().int().min(0).default(0),
    roundingMode: z.enum(["ROUND_HALF_EVEN", "ROUND_HALF_UP"]).default("ROUND_HALF_EVEN"),
  })
  .strict();

const interestReqSchema = z
  .object({
    principalPaise: z.number().int().positive(),
    annualRatePct: z.string().trim().regex(/^\d+(\.\d{1,4})?$/),
    days: z.number().int().min(1).max(3660),
    dayCountConvention: z.enum(["ACT/365", "ACT/360"]).default("ACT/365"),
    compounding: z.enum(["simple", "daily"]).default("simple"),
    roundingMode: z.enum(["ROUND_HALF_EVEN", "ROUND_HALF_UP"]).default("ROUND_HALF_EVEN"),
  })
  .strict();

const calculationEntrySchema = z
  .object({
    entryType: z.enum(["debit", "credit"]),
    amountPaise: z.number().int().positive(),
  })
  .strict();

const statementSummaryReqSchema = z
  .object({
    openingBalancePaise: z.number().int().default(0),
    normalBalance: z.enum(["debit", "credit"]).default("credit"),
    entries: z.array(calculationEntrySchema).max(50000).default([]),
  })
  .strict();

const reconcileReqSchema = z
  .object({
    cachedBalancePaise: z.number().int(),
    normalBalance: z.enum(["debit", "credit"]).default("credit"),
    entries: z.array(calculationEntrySchema).max(100000).default([]),
  })
  .strict();

async function forwardToAnalytics(path: string, body: unknown, requestId?: string): Promise<unknown> {
  const url = `${env.ANALYTICS_SERVICE_URL.replace(/\/$/, "")}${path}`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(requestId ? { "x-request-id": requestId } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new AppError(response.status, "ANALYTICS_VALIDATION_ERROR", "Calculation validation failed", data);
    }
    return data;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(503, "ANALYTICS_UNAVAILABLE", "Python calculation service is unavailable");
  }
}

export function createCalculationsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post(
    "/fee",
    requireRoles("customer", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
    try {
      const parsed = feeReqSchema.parse(req.body);
      const data = await forwardToAnalytics(
        "/api/v1/calculations/fee",
        {
          amount_paise: parsed.amountPaise,
          fee_bps: parsed.feeBps,
          fixed_fee_paise: parsed.fixedFeePaise,
          rounding_mode: parsed.roundingMode,
        },
        req.requestId
      );
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/interest",
    requireRoles("customer", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const parsed = interestReqSchema.parse(req.body);
        const data = await forwardToAnalytics(
          "/api/v1/calculations/interest",
          {
            principal_paise: parsed.principalPaise,
            annual_rate_pct: parsed.annualRatePct,
            days: parsed.days,
            day_count_convention: parsed.dayCountConvention,
            compounding: parsed.compounding,
            rounding_mode: parsed.roundingMode,
          },
          req.requestId
        );
        res.status(200).json(data);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    "/statement-summary",
    requireRoles("customer", "operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const parsed = statementSummaryReqSchema.parse(req.body);
        const data = await forwardToAnalytics(
          "/api/v1/calculations/statement-summary",
          {
            opening_balance_paise: parsed.openingBalancePaise,
            normal_balance: parsed.normalBalance,
            entries: parsed.entries.map((entry) => ({
              entry_type: entry.entryType,
              amount_paise: entry.amountPaise,
            })),
          },
          req.requestId
        );
        res.status(200).json(data);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    "/reconcile",
    requireRoles("operations_analyst", "finance_admin"),
    async (req, res, next) => {
      try {
        const parsed = reconcileReqSchema.parse(req.body);
        const data = await forwardToAnalytics(
          "/api/v1/calculations/reconcile",
          {
            cached_balance_paise: parsed.cachedBalancePaise,
            normal_balance: parsed.normalBalance,
            entries: parsed.entries.map((entry) => ({
              entry_type: entry.entryType,
              amount_paise: entry.amountPaise,
            })),
          },
          req.requestId
        );
        res.status(200).json(data);
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
