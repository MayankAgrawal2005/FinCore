import { Router } from "express";
import { env } from "../../config/env.js";
import { checkDatabaseConnection } from "../../database/pool.js";
import { checkAnalyticsHealth, type DependencyCheckResult } from "../../utils/analytics-client.js";
import { checkRedisConnection } from "../../workers/queue.js";

export interface ReadinessChecks {
  postgres: () => Promise<DependencyCheckResult>;
  redis: () => Promise<DependencyCheckResult>;
  analytics: (requestId?: string) => Promise<DependencyCheckResult>;
}

const defaultChecks: ReadinessChecks = {
  postgres: checkDatabaseConnection,
  redis: checkRedisConnection,
  analytics: checkAnalyticsHealth,
};

export function createHealthRouter(checks: ReadinessChecks = defaultChecks): Router {
  const router = Router();

  router.get("/health", (req, res) => {
    res.status(200).json({
      status: "ok",
      service: "fincore-backend",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      requestId: req.requestId ?? null,
    });
  });

  router.get("/ready", async (req, res, next) => {
    try {
      const [postgres, redis, analytics] = await Promise.all([
        checks.postgres(),
        checks.redis(),
        checks.analytics(req.requestId),
      ]);

      const allReady =
        postgres.status === "ok" && redis.status === "ok" && analytics.status === "ok";

      res.status(allReady ? 200 : 503).json({
        status: allReady ? "ready" : "degraded",
        service: "fincore-backend",
        environment: env.NODE_ENV,
        timestamp: new Date().toISOString(),
        requestId: req.requestId ?? null,
        dependencies: {
          postgres,
          redis,
          analytics,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
