import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { openApiSpec } from "./config/openapi.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { requestLoggerMiddleware } from "./middleware/request-logger.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createBeneficiariesRouter } from "./modules/beneficiaries/beneficiaries.routes.js";
import { createCalculationsRouter } from "./modules/calculations/calculations.routes.js";
import { createCustomerRouter } from "./modules/customer/customer.routes.js";
import { createDisputesRouter } from "./modules/disputes/disputes.routes.js";
import { createHealthRouter, type ReadinessChecks } from "./modules/health/health.routes.js";
import { createHoldsRouter } from "./modules/holds/holds.routes.js";
import { createOperationsRouter } from "./modules/operations/operations.routes.js";
import { createPaymentIntentsRouter } from "./modules/payment-intents/payment-intents.routes.js";
import { createStripeWebhookRouter } from "./modules/payments/webhooks.routes.js";
import { createReconciliationRouter } from "./modules/reconciliation/reconciliation.routes.js";
import { createRefundsRouter } from "./modules/refunds/refunds.routes.js";
import {
  createReversalsRouter,
  createTransactionReversalHandler,
  reversalAuthMiddleware,
} from "./modules/reversals/reversals.routes.js";
import { createRiskRouter } from "./modules/risk/risk.routes.js";
import { createSettlementsRouter } from "./modules/settlements/settlements.routes.js";
import { createStatementsRouter } from "./modules/statements/statements.routes.js";
import { createTransactionsRouter } from "./modules/transactions/transactions.routes.js";
import { createTransfersRouter } from "./modules/transfers/transfers.routes.js";

export interface AppOptions {
  readinessChecks?: ReadinessChecks;
}

function resolveAllowedOrigins(): string[] {
  const origins = new Set<string>([env.FRONTEND_URL.replace(/\/$/, "")]);
  if (env.CORS_ALLOWED_ORIGINS) {
    for (const raw of env.CORS_ALLOWED_ORIGINS.split(",")) {
      const cleaned = raw.trim().replace(/\/$/, "");
      if (cleaned && cleaned !== "*") {
        origins.add(cleaned);
      }
    }
  }
  if (env.NODE_ENV !== "production") {
    if (env.FRONTEND_URL.includes("localhost")) {
      origins.add(env.FRONTEND_URL.replace("localhost", "127.0.0.1").replace(/\/$/, ""));
    } else if (env.FRONTEND_URL.includes("127.0.0.1")) {
      origins.add(env.FRONTEND_URL.replace("127.0.0.1", "localhost").replace(/\/$/, ""));
    }
  }
  return Array.from(origins);
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const allowedOrigins = resolveAllowedOrigins();

  const trustProxyRaw = env.TRUST_PROXY ?? (env.NODE_ENV === "production" ? "1" : undefined);
  if (trustProxyRaw) {
    const parsedProxy =
      trustProxyRaw === "true"
        ? true
        : trustProxyRaw === "false"
          ? false
          : Number.isNaN(Number(trustProxyRaw))
            ? trustProxyRaw
            : Number(trustProxyRaw);
    app.set("trust proxy", parsedProxy);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        const normalizedOrigin = origin?.replace(/\/$/, "");
        if (!normalizedOrigin || allowedOrigins.includes(normalizedOrigin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      allowedHeaders: ["Content-Type", "x-csrf-token", "x-request-id", "x-reauth-token", "Idempotency-Key"],
    })
  );
  app.use(["/api", "/ready"], (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Vary", "Origin, Cookie");
    next();
  });
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);
  // Raw body parser mounted strictly before express.json() for Stripe signature verification
  app.use("/api/v1/webhooks", express.raw({ type: "application/json", limit: "256kb" }), createStripeWebhookRouter());
  app.use(express.json({ limit: "100kb" }));

  app.use(createHealthRouter(options.readinessChecks));

  app.get("/api/openapi.json", (_req, res) => {
    res.json(openApiSpec);
  });
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.get("/api/v1", (req, res) => {
    res.status(200).json({
      service: "fincore-backend",
      apiVersion: "v1",
      status: "assessment-03-ready",
      simulatedPlatform: true,
      docsUrl: "/api/docs",
      requestId: req.requestId ?? null,
    });
  });

  app.use("/api/v1/auth", createAuthRouter());
  app.use("/api/v1/admin", createAdminRouter());
  app.use("/api/v1", createCustomerRouter());
  app.use("/api/v1/beneficiaries", createBeneficiariesRouter());
  app.use("/api/v1/transfers", createTransfersRouter());
  app.post(
    "/api/v1/transactions/:id/reverse",
    ...reversalAuthMiddleware,
    createTransactionReversalHandler()
  );
  app.use("/api/v1/transactions", createTransactionsRouter());
  app.use("/api/v1/payment-intents", createPaymentIntentsRouter());
  app.use("/api/v1/holds", createHoldsRouter());
  app.use("/api/v1/settlements", createSettlementsRouter());
  app.use("/api/v1/reconciliation", createReconciliationRouter());
  app.use("/api/v1/refunds", createRefundsRouter());
  app.use("/api/v1/reversals", createReversalsRouter());
  app.use("/api/v1/disputes", createDisputesRouter());
  app.use("/api/v1/statements", createStatementsRouter());
  app.use("/api/v1/calculations", createCalculationsRouter());
  app.use("/api/v1/operations/risk-alerts", createRiskRouter());
  app.use("/api/v1/operations", createOperationsRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
