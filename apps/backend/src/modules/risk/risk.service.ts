import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { getDatabasePool } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";
import { logger } from "../../utils/logger.js";

export const RISK_DISCLAIMER =
  "Risk scores and flags are automated rule-based decision-support indicators generated from " +
  "synthetic data only. They do not constitute proof of fraud and never alter financial balances.";

export interface RiskFlag {
  code: string;
  points: number;
  detail: string;
}

export interface RiskEvaluationResult {
  score: number;
  severity: "low" | "medium" | "high";
  flags: RiskFlag[];
  disclaimer: string;
}

function evaluateRiskLocallyFallback(params: {
  amountPaise: bigint;
  availableBalancePaise: bigint;
  recentTxCount10m: number;
  recentFailedCount60m: number;
  distinctRecipients24h: number;
}): RiskEvaluationResult {
  let score = 0;
  const flags: RiskFlag[] = [];

  if (params.amountPaise >= 5_000_000n) {
    score += 45;
    flags.push({
      code: "VERY_LARGE_AMOUNT",
      points: 45,
      detail: "Simulated transfer >= INR 50,000.00 threshold",
    });
  } else if (params.amountPaise >= 1_000_000n) {
    score += 30;
    flags.push({
      code: "LARGE_AMOUNT",
      points: 30,
      detail: "Simulated transfer >= INR 10,000.00 threshold",
    });
  }

  if (params.recentTxCount10m >= 4) {
    score += 30;
    flags.push({
      code: "VELOCITY_SPIKE",
      points: 30,
      detail: `${params.recentTxCount10m} transactions in trailing 10 minutes`,
    });
  }

  if (params.recentFailedCount60m >= 3) {
    score += 25;
    flags.push({
      code: "REPEATED_FAILURES",
      points: 25,
      detail: `${params.recentFailedCount60m} failed attempts in trailing 60 minutes`,
    });
  }

  if (params.availableBalancePaise > 0n && params.amountPaise * 100n >= params.availableBalancePaise * 85n) {
    score += 20;
    flags.push({
      code: "HIGH_BALANCE_DRAIN_RATIO",
      points: 20,
      detail: "Outflow represents >= 85% of available simulated balance",
    });
  }

  if (params.distinctRecipients24h >= 5) {
    score += 15;
    flags.push({
      code: "MANY_RECIPIENTS_24H",
      points: 15,
      detail: `${params.distinctRecipients24h} distinct recipients in 24 hours`,
    });
  }

  const capped = Math.min(100, score);
  const severity: "low" | "medium" | "high" =
    capped >= 70 ? "high" : capped >= 30 ? "medium" : "low";

  return {
    score: capped,
    severity,
    flags,
    disclaimer: RISK_DISCLAIMER,
  };
}

export async function evaluateAndPersistRiskAlert(params: {
  transactionId?: string;
  userId: string;
  amountPaise: string;
  requestId?: string;
}): Promise<{
  evaluated: RiskEvaluationResult;
  alertCreated: boolean;
  alertId?: string;
  alertReference?: string;
}> {
  const pool = getDatabasePool();
  if (!pool) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
  }

  const metricsRes = await pool.query<{
    wallet_id: string | null;
    available_paise: string;
    recent_tx_10m: string;
    recent_failed_60m: string;
    distinct_recipients_24h: string;
  }>(
    `SELECT
       w.id AS wallet_id,
       COALESCE(a.balance_paise - a.held_balance_paise, 0)::text AS available_paise,
       (SELECT COUNT(*) FROM fincore.transactions t
        WHERE t.initiated_by_user_id = $1 AND t.created_at >= NOW() - INTERVAL '10 minutes')::text AS recent_tx_10m,
       (SELECT COUNT(*) FROM fincore.transactions t
        WHERE t.initiated_by_user_id = $1 AND t.status = 'failed' AND t.created_at >= NOW() - INTERVAL '60 minutes')::text AS recent_failed_60m,
       (SELECT COUNT(DISTINCT t.destination_wallet_id) FROM fincore.transactions t
        WHERE t.initiated_by_user_id = $1 AND t.created_at >= NOW() - INTERVAL '24 hours')::text AS distinct_recipients_24h
     FROM fincore.users u
     LEFT JOIN fincore.wallets w ON w.user_id = u.id
     LEFT JOIN fincore.accounts a ON a.id = w.account_id
     WHERE u.id = $1`,
    [params.userId]
  );

  const m = metricsRes.rows[0];
  const amountBig = BigInt(params.amountPaise);
  const availableBig = BigInt(m?.available_paise ?? "0");
  const recent10m = Number(m?.recent_tx_10m ?? "0");
  const failed60m = Number(m?.recent_failed_60m ?? "0");
  const distinct24h = Number(m?.distinct_recipients_24h ?? "0");

  let evaluated: RiskEvaluationResult;
  try {
    const analyticsBaseUrl =
      (env.NODE_ENV === "test" ? process.env.ANALYTICS_SERVICE_URL : undefined) ??
      env.ANALYTICS_SERVICE_URL;
    const response = await fetch(`${analyticsBaseUrl.replace(/\/$/, "")}/api/v1/risk/evaluate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(params.requestId ? { "x-request-id": params.requestId } : {}),
      },
      body: JSON.stringify({
        transaction_id: params.transactionId ?? null,
        user_id: params.userId,
        amount_paise: Number(amountBig <= 1_000_000_000_000n ? amountBig : 1_000_000_000_000n),
        available_balance_paise: Number(availableBig > 0n ? availableBig : 0n),
        recent_tx_count_10m: recent10m,
        recent_failed_count_60m: failed60m,
        distinct_recipients_24h: distinct24h,
      }),
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json = (await response.json()) as {
      score: number;
      severity: "low" | "medium" | "high";
      flags: RiskFlag[];
      disclaimer: string;
    };
    evaluated = {
      score: json.score,
      severity: json.severity,
      flags: json.flags,
      disclaimer: json.disclaimer ?? RISK_DISCLAIMER,
    };
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : "unknown", requestId: params.requestId },
      "FastAPI risk endpoint unavailable; using deterministic local rule evaluator fallback"
    );
    evaluated = evaluateRiskLocallyFallback({
      amountPaise: amountBig,
      availableBalancePaise: availableBig,
      recentTxCount10m: recent10m,
      recentFailedCount60m: failed60m,
      distinctRecipients24h: distinct24h,
    });
  }

  if (evaluated.score < 30) {
    return { evaluated, alertCreated: false };
  }

  const alertReference = `RSK-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const insertRes = await pool.query<{ id: string }>(
    `INSERT INTO fincore.risk_alerts (
       alert_reference, transaction_id, user_id, wallet_id, risk_score, severity, flags, status, disclaimer
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'open', $8)
     RETURNING id`,
    [
      alertReference,
      params.transactionId ?? null,
      params.userId,
      m?.wallet_id ?? null,
      evaluated.score,
      evaluated.severity,
      JSON.stringify(evaluated.flags),
      evaluated.disclaimer,
    ]
  );

  await pool.query(
    `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type, entity_id, metadata, request_id)
     VALUES ($1, 'RISK_ALERT_CREATED', 'risk_alert', $2, $3::jsonb, $4)`,
    [
      params.userId,
      insertRes.rows[0].id,
      JSON.stringify({ alertReference, score: evaluated.score, severity: evaluated.severity }),
      params.requestId ?? null,
    ]
  );

  return {
    evaluated,
    alertCreated: true,
    alertId: insertRes.rows[0].id,
    alertReference,
  };
}
