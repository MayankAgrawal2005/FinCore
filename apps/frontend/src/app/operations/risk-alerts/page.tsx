"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiRequest } from "@/lib/api";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface RiskAlertItem {
  id: string;
  alertReference: string;
  transactionReference: string | null;
  userEmail: string;
  walletCode: string | null;
  riskScore: number;
  severity: "low" | "medium" | "high";
  flags: Array<{ code: string; points: number; detail: string }>;
  status: "open" | "investigating" | "dismissed" | "escalated";
  resolutionNote: string | null;
  createdAt: string;
}

export default function OperationsRiskAlertsPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = React.useState("");
  const [banner, setBanner] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const alertsQuery = useQuery({
    queryKey: ["ops-risk-alerts", statusFilter],
    enabled: Boolean(user && perms.canViewRiskAlerts),
    queryFn: () =>
      apiRequest<{
        decisionSupportDisclaimer: string;
        riskAlerts: RiskAlertItem[];
      }>(`/api/v1/operations/risk-alerts${statusFilter ? `?status=${statusFilter}` : ""}`),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: RiskAlertItem["status"] }) =>
      apiRequest(`/api/v1/operations/risk-alerts/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status, resolutionNote: `Marked ${status} in Operations Console` }),
      }),
    onSuccess: async () => {
      setErrorMsg(null);
      setBanner("Risk alert investigation status updated.");
      await queryClient.invalidateQueries({ queryKey: ["ops-risk-alerts"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to update risk alert");
    },
  });

  if (user && !perms.canViewRiskAlerts) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Rule-based Risk Alerts and AML/velocity triage signals are restricted to Operations Analysts and Finance Administrators."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Risk Alerts</h1>
        <p className="text-sm text-slate-600">
          Rule-based simulated scoring and triage queue backed by the Python risk service.
        </p>
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <span>
          {alertsQuery.data?.decisionSupportDisclaimer ??
            "Rule-based risk scoring provides decision support only and is not definitive proof of fraud."}
        </span>
      </div>

      {banner ? (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{banner}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {errorMsg}
        </div>
      ) : null}

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <AlertTriangle className="h-4 w-4" />
              Alert Investigation Queue
            </CardTitle>
            <CardDescription>Filter by status or update triage outcome</CardDescription>
          </div>
          <select
            aria-label="Filter risk alerts by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="escalated">Escalated</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </CardHeader>
        <CardContent className="space-y-3">
          {alertsQuery.isLoading ? (
            <p className="text-sm text-slate-600">Loading risk alerts...</p>
          ) : alertsQuery.isError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
              {alertsQuery.error instanceof ApiError
                ? alertsQuery.error.message
                : "Unable to load risk alerts."}
            </div>
          ) : (alertsQuery.data?.riskAlerts ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No risk alerts match the selected filter.</p>
          ) : (
            alertsQuery.data?.riskAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4 md:flex-row md:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#0f2942]">
                      {alert.alertReference}
                    </span>
                    <Badge
                      variant={
                        alert.severity === "high"
                          ? "destructive"
                          : alert.severity === "medium"
                          ? "warning"
                          : "secondary"
                      }
                    >
                      {alert.severity} (score {alert.riskScore})
                    </Badge>
                    <Badge variant="outline">{alert.status}</Badge>
                  </div>
                  <p className="text-xs text-slate-600">
                    Account: {alert.userEmail} {alert.walletCode ? `(${alert.walletCode})` : ""}
                    {alert.transactionReference ? ` • Tx ${alert.transactionReference}` : ""}
                  </p>
                  {Array.isArray(alert.flags) && alert.flags.length > 0 ? (
                    <ul className="list-disc pl-4 text-xs text-slate-600">
                      {alert.flags.map((flag, idx) => (
                        <li key={`${alert.id}-flag-${idx}`}>
                          {flag.code}: {flag.detail} (+{flag.points})
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                {perms.canUpdateRiskAlerts ? (
                  <div className="flex flex-wrap gap-2">
                    {(["investigating", "escalated", "dismissed"] as const).map((nextStatus) => (
                      <Button
                        key={nextStatus}
                        type="button"
                        size="sm"
                        variant={nextStatus === "escalated" ? "destructive" : "outline"}
                        disabled={alert.status === nextStatus || updateMutation.isPending}
                        onClick={() => updateMutation.mutate({ id: alert.id, status: nextStatus })}
                      >
                        {nextStatus}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
