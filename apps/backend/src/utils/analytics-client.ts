import { env } from "../config/env.js";

export interface DependencyCheckResult {
  status: "ok" | "error" | "not_configured";
  latencyMs?: number;
  message?: string;
}

export async function checkAnalyticsHealth(requestId?: string): Promise<DependencyCheckResult> {
  const startedAt = Date.now();
  const targetUrl = `${env.ANALYTICS_SERVICE_URL.replace(/\/$/, "")}/health`;

  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(requestId ? { "x-request-id": requestId } : {}),
      },
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });

    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      return {
        status: "error",
        latencyMs,
        message: `Analytics service returned HTTP ${response.status}`,
      };
    }

    return {
      status: "ok",
      latencyMs,
      message: "Analytics service reachable",
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const message = error instanceof Error ? error.message : "Analytics service unreachable";
    return {
      status: "error",
      latencyMs,
      message,
    };
  }
}
