"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity, Database, RefreshCw, Server, Cpu, AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface DependencyCheck {
  status: "ok" | "error" | "not_configured";
  latencyMs?: number;
  message?: string;
}

export interface ReadinessResponse {
  status: "ready" | "degraded";
  service: string;
  environment: string;
  timestamp: string;
  requestId?: string;
  dependencies: {
    postgres: DependencyCheck;
    redis: DependencyCheck;
    analytics: DependencyCheck;
  };
}

import { API_BASE_URL } from "@/lib/api";

async function fetchBackendReadiness(): Promise<ReadinessResponse> {
  const response = await fetch(`${API_BASE_URL}/ready`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error(`Unexpected response status ${response.status}`);
  }

  return (await response.json()) as ReadinessResponse;
}

function statusBadge(status: "ok" | "error" | "not_configured" | "unreachable") {
  switch (status) {
    case "ok":
      return <Badge variant="success">Connected</Badge>;
    case "not_configured":
      return <Badge variant="warning">Not Configured</Badge>;
    case "unreachable":
      return <Badge variant="destructive">Unreachable</Badge>;
    case "error":
    default:
      return <Badge variant="destructive">Unavailable</Badge>;
  }
}

export function ServiceStatus() {
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["backend-readiness"],
    queryFn: fetchBackendReadiness,
    refetchInterval: 15000,
  });

  const backendReachable = !isLoading && !isError && Boolean(data);

  return (
    <section aria-labelledby="service-status-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="service-status-heading" className="text-xl font-semibold text-slate-900">
            Foundation Service Connectivity
          </h2>
          <p className="text-sm text-slate-600">
            Live status queried from Express backend (
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{`${API_BASE_URL}/ready`}</code>)
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh Status
        </button>
      </div>

      {isError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">
              Unable to reach Express backend at {API_BASE_URL || "the API proxy gateway"}
            </p>
            <p className="mt-1 text-rose-700">
              {error instanceof Error
                ? error.message
                : "Network request failed. Ensure the backend service is reachable."}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Server className="h-4 w-4 text-slate-600" />
              Express Core API
            </CardTitle>
            {isLoading ? (
              <Badge variant="secondary">Checking...</Badge>
            ) : backendReachable ? (
              statusBadge("ok")
            ) : (
              statusBadge("unreachable")
            )}
          </CardHeader>
          <CardContent>
            <CardDescription>Port 5000 • Primary business API &amp; readiness gateway</CardDescription>
            <p className="mt-2 text-xs text-slate-500">
              {data
                ? `Overall status: ${data.status} (${data.environment})`
                : isLoading
                  ? "Querying /ready endpoint..."
                  : "Backend not responding"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Cpu className="h-4 w-4 text-slate-600" />
              FastAPI Analytics
            </CardTitle>
            {isLoading ? (
              <Badge variant="secondary">Checking...</Badge>
            ) : data ? (
              statusBadge(data.dependencies.analytics.status)
            ) : (
              statusBadge("unreachable")
            )}
          </CardHeader>
          <CardContent>
            <CardDescription>Port 8000 • Checked through Express backend</CardDescription>
            <p className="mt-2 text-xs text-slate-500">
              {data
                ? data.dependencies.analytics.message ??
                  `Latency: ${data.dependencies.analytics.latencyMs ?? 0} ms`
                : "Requires backend connection to inspect analytics service"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4 text-slate-600" />
              PostgreSQL (Supabase / Local)
            </CardTitle>
            {isLoading ? (
              <Badge variant="secondary">Checking...</Badge>
            ) : data ? (
              statusBadge(data.dependencies.postgres.status)
            ) : (
              statusBadge("unreachable")
            )}
          </CardHeader>
          <CardContent>
            <CardDescription>Server-only pg pool • SELECT 1 readiness check</CardDescription>
            <p className="mt-2 text-xs text-slate-500">
              {data
                ? data.dependencies.postgres.message ??
                  `Latency: ${data.dependencies.postgres.latencyMs ?? 0} ms`
                : "Requires backend connection to inspect database"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4 text-slate-600" />
              Redis &amp; BullMQ
            </CardTitle>
            {isLoading ? (
              <Badge variant="secondary">Checking...</Badge>
            ) : data ? (
              statusBadge(data.dependencies.redis.status)
            ) : (
              statusBadge("unreachable")
            )}
          </CardHeader>
          <CardContent>
            <CardDescription>Port 6379 • Cache and background job queue</CardDescription>
            <p className="mt-2 text-xs text-slate-500">
              {data
                ? data.dependencies.redis.message ??
                  `Latency: ${data.dependencies.redis.latencyMs ?? 0} ms`
                : "Requires backend connection to inspect Redis"}
            </p>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
