import { env } from "../../config/env.js";
import { getDatabasePool } from "../../database/pool.js";
import { logger } from "../../utils/logger.js";
import { createBullQueue } from "../../workers/queue.js";

export interface NotificationPayload {
  channel: "email" | "sms";
  recipient: string;
  eventType: string;
  entityId?: string;
  idempotencyKey: string;
  subject?: string;
  message: string;
}

const notificationQueue = createBullQueue("fincore-notifications");

/**
 * Safely enqueues a post-commit notification without throwing into financial callers.
 */
export async function enqueueNotificationJob(input: NotificationPayload): Promise<{
  queued: boolean;
  jobRecordId?: string;
  warning?: string;
}> {
  const pool = getDatabasePool();
  if (!pool) {
    return { queued: false, warning: "Database unavailable" };
  }

  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO fincore.notification_jobs (
         channel, recipient, event_type, entity_id, idempotency_key, status, payload
       )
       VALUES ($1, $2, $3, $4, $5, 'queued', $6::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        input.channel,
        input.recipient,
        input.eventType,
        input.entityId ?? null,
        input.idempotencyKey,
        JSON.stringify({ subject: input.subject ?? null, message: input.message }),
      ]
    );

    const recordId = inserted.rows[0]?.id;
    if (!recordId) {
      return { queued: true, warning: "Duplicate notification idempotencyKey skipped" };
    }

    await notificationQueue.add(
      input.eventType,
      { ...input, jobRecordId: recordId },
      {
        jobId: input.idempotencyKey,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      }
    );

    return { queued: true, jobRecordId: recordId };
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : "unknown", eventType: input.eventType },
      "Notification enqueue degraded cleanly without impacting financial transaction"
    );
    return {
      queued: false,
      warning: error instanceof Error ? error.message : "Queue unavailable",
    };
  }
}

export async function processNotificationDelivery(
  payload: NotificationPayload & { jobRecordId?: string }
): Promise<{ status: "sent" | "failed" | "sandbox_skipped"; detail: string }> {
  const pool = getDatabasePool();

  let status: "sent" | "failed" | "sandbox_skipped" = "sandbox_skipped";
  let providerMessageId: string | null = null;
  let lastError: string | null = null;

  try {
    if (payload.channel === "email") {
      const token = env.MAILTRAP_API_TOKEN;
      const inboxId = env.MAILTRAP_INBOX_ID;
      if (!token || !inboxId) {
        status = "sandbox_skipped";
        lastError = "Mailtrap sandbox credentials (MAILTRAP_API_TOKEN, MAILTRAP_INBOX_ID) not configured";
      } else {
        const res = await fetch(`https://sandbox.api.mailtrap.io/api/send/${inboxId}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: { email: env.MAILTRAP_SENDER_EMAIL ?? "sandbox@fincore.demo", name: "FinCore Sandbox" },
            to: [{ email: payload.recipient }],
            subject: payload.subject ?? `FinCore Notice: ${payload.eventType}`,
            text: payload.message,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          throw new Error(`Mailtrap sandbox returned HTTP ${res.status}`);
        }
        const json = (await res.json()) as { message_ids?: string[] };
        status = "sent";
        providerMessageId = json.message_ids?.[0] ?? "mailtrap-sandbox-ok";
      }
    } else {
      const sid = env.TWILIO_ACCOUNT_SID;
      const auth = env.TWILIO_AUTH_TOKEN;
      const fromNum = env.TWILIO_FROM_NUMBER;
      if (!sid || !auth || !fromNum) {
        status = "sandbox_skipped";
        lastError = "Twilio test credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER) not configured";
      } else {
        const form = new URLSearchParams({
          To: payload.recipient,
          From: fromNum,
          Body: payload.message,
        });
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          throw new Error(`Twilio test API returned HTTP ${res.status}`);
        }
        const json = (await res.json()) as { sid?: string };
        status = "sent";
        providerMessageId = json.sid ?? "twilio-test-ok";
      }
    }
  } catch (error) {
    status = "failed";
    lastError = error instanceof Error ? error.message : "Notification delivery error";
  }

  if (pool && payload.jobRecordId) {
    await pool
      .query(
        `UPDATE fincore.notification_jobs
         SET status = $2,
             provider_message_id = COALESCE($3, provider_message_id),
             attempts = attempts + 1,
             last_error = $4,
             updated_at = NOW()
         WHERE id = $1`,
        [payload.jobRecordId, status, providerMessageId, lastError]
      )
      .catch(() => undefined);
  }

  return { status, detail: lastError ?? providerMessageId ?? status };
}
