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

    await Promise.race([
      notificationQueue.add(
        input.eventType,
        { ...input, jobRecordId: recordId },
        {
          jobId: input.idempotencyKey,
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: 100,
          removeOnFail: 200,
        }
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Notification queue timed out")), 2000).unref()
      ),
    ]);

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

const MAILTRAP_SANDBOX_BASE = "https://sandbox.api.mailtrap.io/api/send";

function readSandboxEnv(key: string, envValue?: string): string | undefined {
  return (env.NODE_ENV === "test" ? process.env[key] : undefined) ?? envValue ?? process.env[key];
}

export async function notifyCustomerByTransactionId(params: {
  transactionId: string;
  eventType: "REFUND_COMPLETED" | "REVERSAL_COMPLETED";
  idempotencyKey: string;
  subject: string;
  message: string;
}): Promise<void> {
  const pool = getDatabasePool();
  if (!pool) return;

  try {
    const res = await pool.query<{ email: string }>(
      `SELECT u.email
       FROM fincore.transactions t
       JOIN fincore.users u ON u.id = t.initiated_by_user_id
       WHERE t.id = $1`,
      [params.transactionId]
    );
    const email = res.rows[0]?.email;
    if (!email) return;

    await enqueueNotificationJob({
      channel: "email",
      recipient: email,
      eventType: params.eventType,
      entityId: params.transactionId,
      idempotencyKey: params.idempotencyKey,
      subject: params.subject,
      message: params.message,
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : "unknown", transactionId: params.transactionId },
      "Post-commit transaction customer notification skipped cleanly"
    );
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
      const token = readSandboxEnv("MAILTRAP_API_TOKEN", env.MAILTRAP_API_TOKEN);
      const inboxId = readSandboxEnv("MAILTRAP_INBOX_ID", env.MAILTRAP_INBOX_ID);
      const senderEmail = readSandboxEnv("MAILTRAP_SENDER_EMAIL", env.MAILTRAP_SENDER_EMAIL) ?? "sandbox@fincore.demo";

      if (!token || !inboxId) {
        status = "sandbox_skipped";
        lastError = "Mailtrap sandbox credentials (MAILTRAP_API_TOKEN, MAILTRAP_INBOX_ID) not configured";
      } else {
        const res = await fetch(`${MAILTRAP_SANDBOX_BASE}/${encodeURIComponent(inboxId)}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: { email: senderEmail, name: "FinCore Sandbox" },
            to: [{ email: payload.recipient }],
            subject: payload.subject ?? `FinCore Notice: ${payload.eventType}`,
            text: payload.message,
            category: payload.eventType,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          throw new Error(`Mailtrap sandbox returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ""}`);
        }
        const json = (await res.json()) as { message_ids?: string[] };
        status = "sent";
        providerMessageId = json.message_ids?.[0] ?? "mailtrap-sandbox-ok";
      }
    } else {
      const sid = readSandboxEnv("TWILIO_ACCOUNT_SID", env.TWILIO_ACCOUNT_SID);
      const auth = readSandboxEnv("TWILIO_AUTH_TOKEN", env.TWILIO_AUTH_TOKEN);
      const fromNum = readSandboxEnv("TWILIO_FROM_NUMBER", env.TWILIO_FROM_NUMBER);
      const approvedRecipient = readSandboxEnv("TWILIO_TEST_RECIPIENT", env.TWILIO_TEST_RECIPIENT);

      if (!sid || !auth || !fromNum || !approvedRecipient) {
        status = "sandbox_skipped";
        lastError =
          "Twilio trial SMS skipped cleanly: configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, and verified TWILIO_TEST_RECIPIENT (never sends to arbitrary numbers)";
      } else {
        const form = new URLSearchParams({
          To: approvedRecipient,
          From: fromNum,
          Body: payload.message,
        });
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          throw new Error(`Twilio trial API returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ""}`);
        }
        const json = (await res.json()) as { sid?: string };
        status = "sent";
        providerMessageId = json.sid ?? "twilio-trial-ok";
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
