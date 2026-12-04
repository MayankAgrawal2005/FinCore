"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Info, ShieldCheck } from "lucide-react";
import {
  DailyVolumeChart,
  FlowBreakdownBars,
  StatusDistributionChart,
  type DailyReportRow,
} from "@/components/analytics-charts";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface OperationsReportResponse {
  simulatedPlatform: true;
  report: {
    totalVolumePaise: string;
    incomingFundingVolumePaise: string;
    outgoingTransferVolumePaise: string;
    refundedCount: number;
    refundedVolumePaise: string;
    reversalsCount: number;
    reversedVolumePaise: string;
    netFlowPaise: string;
    completedCount: number;
    pendingCount: number;
    failedCount: number;
    fundingBreakdown: {
      razorpayCount: number;
      razorpayVolumePaise: string;
      simulatedCount: number;
      simulatedVolumePaise: string;
    };
    velocityMetrics: {
      last24hCount: number;
      last24hVolumePaise: string;
      avgTransactionPaise: string;
      activeDaysCount: number;
    };
    ledgerSummary: {
      totalCreditsPaise: string;
      totalDebitsPaise: string;
      variancePaise: string;
      isBalanced: boolean;
    };
    pythonAnalytics: {
      service: string;
      verified: boolean;
      isBalanced: boolean | null;
      variancePaise: string | null;
      reason?: string;
    };
    definitions: {
      grossTransactionVolume: string;
      netCustomerFlow: string;
      ledgerInvariant: string;
    };
    dailyActivity: DailyReportRow[];
  };
}

export default function OperationsReportsPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [applied, setApplied] = React.useState<{ fromDate: string; toDate: string }>({
    fromDate: "",
    toDate: "",
  });

  const queryParams = new URLSearchParams();
  if (applied.fromDate) queryParams.set("fromDate", applied.fromDate);
  if (applied.toDate) queryParams.set("toDate", applied.toDate);
  const queryString = queryParams.toString();

  const reportQuery = useQuery({
    queryKey: ["ops-reports", applied.fromDate, applied.toDate],
    queryFn: () =>
      apiRequest<OperationsReportResponse>(
        `/api/v1/operations/reports${queryString ? `?${queryString}` : ""}`
      ),
    enabled: Boolean(user && perms.canViewReports),
  });

  if (user && !perms.canViewReports) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Financial Reports and analytics charts are restricted to Operations Analysts and Finance Administrators."
      />
    );
  }

  function applyFilter(e: React.FormEvent) {
    e.preventDefault();
    setApplied({ fromDate, toDate });
  }

  const report = reportQuery.data?.report;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Financial Reports &amp; Analytics</h2>
        <p className="text-sm text-slate-600">
          Database-backed daily volume, transaction status distribution, funding vs refund/reversal flow, and FastAPI Decimal ledger verification.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={applyFilter} className="grid gap-4 sm:grid-cols-3 sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="rep-from">From Date (UTC)</Label>
              <Input
                id="rep-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rep-to">To Date (UTC)</Label>
              <Input
                id="rep-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit">Apply Range</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setFromDate("");
                  setToDate("");
                  setApplied({ fromDate: "", toDate: "" });
                }}
              >
                Reset
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {reportQuery.isLoading ? (
        <p className="text-sm text-slate-600">Generating financial report...</p>
      ) : reportQuery.isError ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {reportQuery.error instanceof Error ? reportQuery.error.message : "Failed to load financial report."}
        </div>
      ) : report ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Gross Completed Volume</CardDescription>
                <CardTitle className="text-xl">{formatInrFromPaise(report.totalVolumePaise)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  Avg tx: {formatInrFromPaise(report.velocityMetrics.avgTransactionPaise)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Net Customer Funding Flow</CardDescription>
                <CardTitle className="text-xl">{formatInrFromPaise(report.netFlowPaise)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">Funding minus refunds &amp; reversals</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Refunds + Reversals</CardDescription>
                <CardTitle className="text-xl">
                  {formatInrFromPaise(
                    (
                      BigInt(report.refundedVolumePaise) + BigInt(report.reversedVolumePaise)
                    ).toString()
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  {report.refundedCount} refunds • {report.reversalsCount} reversals
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>24h Payment Velocity</CardDescription>
                <CardTitle className="text-xl">{report.velocityMetrics.last24hCount} tx</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  {formatInrFromPaise(report.velocityMetrics.last24hVolumePaise)} in last 24h
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Daily Transaction Volume (INR)</CardTitle>
                <CardDescription>Completed volume per UTC day across the last 14 active days.</CardDescription>
              </CardHeader>
              <CardContent>
                <DailyVolumeChart rows={report.dailyActivity} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Payment Status Distribution</CardTitle>
                <CardDescription>Completed vs pending vs failed counts in range.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <StatusDistributionChart
                  completedCount={report.completedCount}
                  pendingCount={report.pendingCount}
                  failedCount={report.failedCount}
                />
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-slate-800">Funding Source Breakdown</p>
                  <p className="mt-1 text-slate-600">
                    Razorpay Test Mode: {report.fundingBreakdown.razorpayCount} tx (
                    {formatInrFromPaise(report.fundingBreakdown.razorpayVolumePaise)})
                  </p>
                  <p className="text-slate-600">
                    Simulated / Seeded Direct: {report.fundingBreakdown.simulatedCount} tx (
                    {formatInrFromPaise(report.fundingBreakdown.simulatedVolumePaise)})
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Flow Breakdown</CardTitle>
                <CardDescription>Comparison of inflows, transfers, refunds, and reversals.</CardDescription>
              </CardHeader>
              <CardContent>
                <FlowBreakdownBars
                  fundingPaise={report.incomingFundingVolumePaise}
                  transferPaise={report.outgoingTransferVolumePaise}
                  refundedPaise={report.refundedVolumePaise}
                  reversedPaise={report.reversedVolumePaise}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" /> Ledger Balance &amp; Python Verification
                </CardTitle>
                <CardDescription>Global double-entry check across all posted ledger entries.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3">
                  <div>
                    <p className="text-slate-500">Total Ledger Credits</p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {formatInrFromPaise(report.ledgerSummary.totalCreditsPaise)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Total Ledger Debits</p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {formatInrFromPaise(report.ledgerSummary.totalDebitsPaise)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                  <span className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="h-4 w-4" />
                    SQL Invariant: {report.ledgerSummary.isBalanced ? "BALANCED (0 paise variance)" : "VARIANCE DETECTED"}
                  </span>
                  <span>
                    FastAPI Decimal:{" "}
                    {report.pythonAnalytics.verified
                      ? report.pythonAnalytics.isBalanced
                        ? "VERIFIED"
                        : "MISMATCH"
                      : report.pythonAnalytics.reason ?? "Unavailable"}
                  </span>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-600">
                  <p className="mb-1 flex items-center gap-1 font-semibold text-slate-800">
                    <Info className="h-3.5 w-3.5" /> Metric Definitions
                  </p>
                  <p>• Gross Volume: {report.definitions.grossTransactionVolume}</p>
                  <p>• Net Flow: {report.definitions.netCustomerFlow}</p>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Daily Breakdown (UTC)</CardTitle>
              <CardDescription>Up to 30 recent daily aggregates.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {report.dailyActivity.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No activity found for the selected date range.
                </p>
              ) : (
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Transactions</th>
                      <th className="py-2 pr-3">Completed</th>
                      <th className="py-2 pr-3">Failed</th>
                      <th className="py-2 pr-3 text-right">Funding</th>
                      <th className="py-2 pr-3 text-right">Transfers</th>
                      <th className="py-2 text-right">Completed Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.dailyActivity.map((row) => (
                      <tr key={row.date}>
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{row.date}</td>
                        <td className="py-2.5 pr-3 text-slate-700">{row.transactionCount}</td>
                        <td className="py-2.5 pr-3 text-emerald-700">{row.completedCount}</td>
                        <td className="py-2.5 pr-3 text-rose-700">{row.failedCount}</td>
                        <td className="py-2.5 pr-3 text-right text-slate-700">
                          {formatInrFromPaise(row.fundingPaise ?? "0")}
                        </td>
                        <td className="py-2.5 pr-3 text-right text-slate-700">
                          {formatInrFromPaise(row.transferPaise ?? "0")}
                        </td>
                        <td className="py-2.5 text-right font-semibold text-slate-900">
                          {formatInrFromPaise(row.volumePaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
