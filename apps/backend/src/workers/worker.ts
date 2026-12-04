import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { closeDatabasePool, getDatabasePool, withTransaction } from "../database/pool.js";
import {
  type NotificationPayload,
  processNotificationDelivery,
} from "../modules/notifications/notifications.service.js";
import { logger } from "../utils/logger.js";
import { closeRedisAndQueues } from "./queue.js";

export async function expireOverdueHolds(): Promise<number> {
  const pool = getDatabasePool();
  if (!pool) return 0;

  return withTransaction(async (client) => {
    const overdue = await client.query<{ id: string; account_id: string; amount_paise: string }>(
      `SELECT id, account_id, amount_paise::text
       FROM fincore.holds
       WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW()
       FOR UPDATE SKIP LOCKED`
    );

    for (const hold of overdue.rows) {
      await client.query(`SELECT id FROM fincore.accounts WHERE id = $1 FOR UPDATE`, [hold.account_id]);
      await client.query(
        `UPDATE fincore.accounts
         SET held_balance_paise = GREATEST(0, held_balance_paise - $2::bigint), updated_at = NOW()
         WHERE id = $1`,
        [hold.account_id, hold.amount_paise]
      );
      await client.query(
        `UPDATE fincore.holds SET status = 'expired', expired_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [hold.id]
      );
      await client.query(
        `INSERT INTO fincore.audit_logs (action, entity_type, entity_id, metadata)
         VALUES ('HOLD_AUTO_EXPIRED', 'hold', $1, $2::jsonb)`,
        [hold.id, JSON.stringify({ amountPaise: hold.amount_paise })]
      );
    }

    return overdue.rows.length;
  });
}

function startWorkerProcess(): void {
  const worker = new Worker<NotificationPayload & { jobRecordId?: string }>(
    "fincore-notifications",
    async (job) => {
      const result = await processNotificationDelivery(job.data);
      if (result.status === "failed") {
        throw new Error(result.detail);
      }
      return result;
    },
    {
      connection: {
        url: env.REDIS_URL,
        maxRetriesPerRequest: null,
      },
      concurrency: 5,
    }
  );

  worker.on("completed", (job) => {
    logger.info({ jobId: job.id, eventType: job.name }, "Background notification job processed");
  });

  worker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, "Background notification job failed");
  });

  const holdTimer = setInterval(() => {
    void expireOverdueHolds()
      .then((count) => {
        if (count > 0) {
          logger.info({ expiredCount: count }, "Expired overdue active holds");
        }
      })
      .catch((err) => {
        logger.warn({ err: err instanceof Error ? err.message : "unknown" }, "Hold expiration sweep error");
      });
  }, 60_000).unref();

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(holdTimer);
    logger.info({ signal }, "Shutting down FinCore worker gracefully");
    await Promise.allSettled([worker.close(), closeRedisAndQueues(), closeDatabasePool()]);
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  logger.info("FinCore BullMQ worker started (fincore-notifications + hold expiration)");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("worker.ts") || process.argv[1]?.endsWith("worker.js")) {
  startWorkerProcess();
}
