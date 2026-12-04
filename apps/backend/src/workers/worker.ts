import { Worker } from "bullmq";
import { closeDatabasePool, getDatabasePool, withTransaction } from "../database/pool.js";
import {
  type NotificationPayload,
  processNotificationDelivery,
} from "../modules/notifications/notifications.service.js";
import { logger } from "../utils/logger.js";
import { buildBullRedisConnection, closeRedisAndQueues } from "./queue.js";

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

export async function recoverPendingNotifications(): Promise<number> {
  const pool = getDatabasePool();
  if (!pool) return 0;

  // Claim queued jobs untouched for >= 30s (e.g. after Redis wipe or container wake)
  // without holding row locks across outbound Mailtrap/Twilio HTTP calls.
  const claimed = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      channel: "email" | "sms";
      recipient: string;
      event_type: string;
      entity_id: string | null;
      idempotency_key: string;
      payload: { subject?: string | null; message?: string };
    }>(
      `WITH stale AS (
         SELECT id
         FROM fincore.notification_jobs
         WHERE status = 'queued'
           AND attempts < 3
           AND updated_at <= NOW() - INTERVAL '30 seconds'
         ORDER BY created_at ASC
         LIMIT 10
         FOR UPDATE SKIP LOCKED
       )
       UPDATE fincore.notification_jobs nj
       SET updated_at = NOW()
       FROM stale
       WHERE nj.id = stale.id
       RETURNING nj.id, nj.channel, nj.recipient, nj.event_type, nj.entity_id, nj.idempotency_key, nj.payload`
    );
    return res.rows;
  });

  for (const row of claimed) {
    await processNotificationDelivery({
      jobRecordId: row.id,
      channel: row.channel,
      recipient: row.recipient,
      eventType: row.event_type,
      entityId: row.entity_id ?? undefined,
      idempotencyKey: row.idempotency_key,
      subject: row.payload?.subject ?? undefined,
      message: row.payload?.message ?? `FinCore Notice: ${row.event_type}`,
    }).catch((err) => {
      logger.warn(
        { jobRecordId: row.id, err: err instanceof Error ? err.message : "unknown" },
        "Pending notification recovery error"
      );
    });
  }

  return claimed.length;
}

function startWorkerProcess(): void {
  const connection = buildBullRedisConnection();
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
      connection,
      concurrency: 5,
    }
  );

  worker.on("completed", (job) => {
    logger.info({ jobId: job.id, eventType: job.name }, "Background notification job processed");
  });

  worker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, "Background notification job failed");
  });

  worker.on("error", (err) => {
    logger.warn({ err: err.message }, "BullMQ worker connection warning");
  });

  async function runMaintenanceSweeps(): Promise<void> {
    await expireOverdueHolds()
      .then((count) => {
        if (count > 0) {
          logger.info({ expiredCount: count }, "Expired overdue active holds");
        }
      })
      .catch((err) => {
        logger.warn({ err: err instanceof Error ? err.message : "unknown" }, "Hold expiration sweep error");
      });

    await recoverPendingNotifications()
      .then((count) => {
        if (count > 0) {
          logger.info({ recoveredCount: count }, "Recovered pending notification jobs from PostgreSQL");
        }
      })
      .catch((err) => {
        logger.warn({ err: err instanceof Error ? err.message : "unknown" }, "Notification recovery sweep error");
      });
  }

  const startupTimer = setTimeout(() => {
    void runMaintenanceSweeps();
  }, 5_000).unref();

  const sweepTimer = setInterval(() => {
    void runMaintenanceSweeps();
  }, 60_000).unref();

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    clearTimeout(startupTimer);
    clearInterval(sweepTimer);
    logger.info({ signal }, "Shutting down FinCore worker gracefully");
    await Promise.allSettled([worker.close(), closeRedisAndQueues(), closeDatabasePool()]);
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  logger.info("FinCore BullMQ worker started (fincore-notifications + hold expiration + PG recovery)");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("worker.ts") || process.argv[1]?.endsWith("worker.js")) {
  startWorkerProcess();
}
