import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { openApiSpec } from "./config/openapi.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { requestLoggerMiddleware } from "./middleware/request-logger.js";
import { createHealthRouter, type ReadinessChecks } from "./modules/health/health.routes.js";

export interface AppOptions {
  readinessChecks?: ReadinessChecks;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);

  app.use(createHealthRouter(options.readinessChecks));

  app.get("/api/openapi.json", (_req, res) => {
    res.json(openApiSpec);
  });
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.get("/api/v1", (req, res) => {
    res.status(200).json({
      service: "fincore-backend",
      apiVersion: "v1",
      status: "foundation-ready",
      simulatedPlatform: true,
      docsUrl: "/api/docs",
      requestId: req.requestId ?? null,
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
