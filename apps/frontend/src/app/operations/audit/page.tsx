"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Server, ShieldCheck } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface AuditLogRow {
  id: string;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  createdAt: string;
}

interface ReadinessResponse {
  status: string;
  service: string;
  environment?: string;
  dependencies?: {
    postgres?: { status: string; message?: string };
    redis?: { status: string; message?: string };
    analytics?: { status: string; message?: string };
  };
}

export default function OperationsAuditPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);

  const auditQuery = useQuery({
    queryKey: ["admin-audit-logs"],
    enabled: Boolean(user && perms.canViewSecurityAudit),
    queryFn: () =>
      apiRequest<{ auditLogs: AuditLogRow[] }>("/api/v1/admin/audit-logs?limit=50").then(
        (r) => r.auditLogs
      ),
  });

  const readyQuery = useQuery({
    queryKey: ["platform-ready-audit"],
    enabled: Boolean(user && perms.canViewSecurityAudit),
    queryFn: () => apiRequest<ReadinessResponse>("/ready"),
  });

  if (user && !perms.canViewSecurityAudit) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Platform-wide security audit logs and infrastructure readiness diagnostics are restricted to Platform Administrators."
      />
    );
  }

  const ready = readyQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">
            Security Audit &amp; System Health
          </h1>
          <p className="text-sm text-slate-600">
            Immutable security audit trail and live Express / PostgreSQL / Redis / FastAPI readiness checks.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void readyQuery.refetch()}>
          Refresh Health
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <Server className="h-4 w-4" /> Infrastructure Readiness
          </CardTitle>
          <CardDescription>Live `/ready` verification from Express gateway.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">PostgreSQL</span>
              <Badge variant={ready?.dependencies?.postgres?.status === "ok" ? "success" : "destructive"}>
                {ready?.dependencies?.postgres?.status === "ok" ? "Connected" : "Degraded"}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">{ready?.dependencies?.postgres?.message ?? "-"}</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">Redis &amp; BullMQ</span>
              <Badge variant={ready?.dependencies?.redis?.status === "ok" ? "success" : "destructive"}>
                {ready?.dependencies?.redis?.status === "ok" ? "Connected" : "Degraded"}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">{ready?.dependencies?.redis?.message ?? "-"}</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">FastAPI Analytics</span>
              <Badge variant={ready?.dependencies?.analytics?.status === "ok" ? "success" : "destructive"}>
                {ready?.dependencies?.analytics?.status === "ok" ? "Connected" : "Degraded"}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">{ready?.dependencies?.analytics?.message ?? "-"}</p>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <ShieldCheck className="h-4 w-4" /> Security Audit Logs (Immutable)
          </CardTitle>
          <CardDescription>
            Authentication, role updates, session revocations, and system security actions.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {auditQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading security audit trail...</p>
          ) : auditQuery.isError ? (
            <p role="alert" className="text-sm text-rose-600">
              {auditQuery.error instanceof Error ? auditQuery.error.message : "Failed to load audit logs."}
            </p>
          ) : (
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-slate-200 uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Time (UTC)</th>
                  <th className="py-2 pr-4">Actor</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">Entity</th>
                  <th className="py-2">Request ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(auditQuery.data ?? []).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2 pr-4 text-slate-800">{log.actorEmail ?? "System"}</td>
                    <td className="py-2 pr-4 font-mono font-semibold text-[#0f2942]">{log.action}</td>
                    <td className="py-2 pr-4 text-slate-600">{log.entityType}</td>
                    <td className="py-2 font-mono text-slate-500">{log.requestId ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
