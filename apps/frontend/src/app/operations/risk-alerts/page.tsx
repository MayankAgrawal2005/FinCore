"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError, apiRequest } from "@/lib/api";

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
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = React.useState("");
  const [banner, setBanner] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const alertsQuery = useQuery({
    queryKey: ["ops-risk-alerts", statusFilter],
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Risk Alerts</h1>
        <p className="text-sm text-slate-600">
          Rule-based velocity, high-value, and pattern indicators for operations investigation.
        </p>
      </div>

      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
        <div>
          <p className="font-semibold">Decision Support Only — Not Proof of Fraud</p>
          <p className="mt-0.5 text-amber-800">
            {alertsQuery.data?.decisionSupportDisclaimer ??
              "Risk scores and flags are automated rule-based indicators on synthetic data and never modify financial balances."}
          </p>
        </div>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{banner}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {errorMsg}
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <AlertTriangle className="h-4 w-4" />
              Risk Alert Queue
            </CardTitle>
            <CardDescription>Review and triage rule-triggered alerts</CardDescription>
          </div>
          <select
            aria-label="Filter alert status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
          >
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="escalated">Escalated</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </CardHeader>
        <CardContent>
          {alertsQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading risk alerts...</p>
          ) : !alertsQuery.data || alertsQuery.data.riskAlerts.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No risk alerts recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Alert Ref</th>
                    <th className="py-2 pr-4">User / Wallet</th>
                    <th className="py-2 pr-4">Score</th>
                    <th className="py-2 pr-4">Flags</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 text-right">Triage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {alertsQuery.data.riskAlerts.map((alert) => (
                    <tr key={alert.id}>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-800">{alert.alertReference}</td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        {alert.userEmail} {alert.walletCode ? `(${alert.walletCode})` : ""}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={alert.severity === "high" ? "destructive" : "warning"}>
                          {alert.riskScore} ({alert.severity})
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {alert.flags.map((f) => f.code).join(", ") || "—"}
                      </td>
                      <td className="py-3 pr-4 capitalize text-slate-700">{alert.status}</td>
                      <td className="py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => updateMutation.mutate({ id: alert.id, status: "investigating" })}
                          >
                            Investigate
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => updateMutation.mutate({ id: alert.id, status: "dismissed" })}
                          >
                            Dismiss
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
