import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDatabasePool } from "./database/pool.js";
import { logger } from "./utils/logger.js";
import { closeRedisAndQueues } from "./workers/queue.js";

const app = createApp();

const server = app.listen(env.PORT, "0.0.0.0", () => {
  logger.info(
    {
      port: env.PORT,
      environment: env.NODE_ENV,
      analyticsServiceUrl: env.ANALYTICS_SERVICE_URL,
    },
    "FinCore backend listening"
  );
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info({ signal }, "Graceful shutdown initiated");

  server.close(async (closeErr) => {
    if (closeErr) {
      logger.error({ err: closeErr.message }, "Error closing HTTP server");
    }

    await Promise.allSettled([closeRedisAndQueues(), closeDatabasePool()]);
    logger.info("FinCore backend shutdown complete");
    process.exit(closeErr ? 1 : 0);
  });

  setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
