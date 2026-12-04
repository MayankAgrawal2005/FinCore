"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  Landmark,
  ShieldAlert,
  Users,
} from "lucide-react";
import { DisputeStatusBadge, TransactionStatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise, parsePercentageToBps, parseRupeesToPaise } from "@/lib/money";
import { getRoleConfig } from "@/lib/rbac";

interface OverviewResponse {
  simulatedPlatform: true;
  role: string;
  overview: {
    totalCustomers?: number;
    totalWallets?: number;
    totalTransactions?: number;
    completedTransactions?: number;
    failedTransactions?: number;
    pendingTransactions?: number;
    totalVolumePaise?: string;
    openDisputes?: number;
    supportMetrics?: {
      openDisputes: number;
      inReviewDisputes: number;
      resolvedDisputes: number;
      rejectedDisputes: number;
      totalDisputes: number;
    };
    recentDisputes?: Array<{
      id: string;
      disputeReference: string;
      transactionReference: string;
      customerName: string;
      status: string;
      createdAt: string;
    }>;
    analystMetrics?: {
      successRatePct: number;
      openRiskAlerts: number;
      highRiskAlerts: number;
      pendingSettlements: number;
      failedSettlements: number;
      last24hTransactions: number;
      recentRiskAlerts: Array<{
        id: string;
        ruleCode: string;
        severity: string;
        status: string;
        createdAt: string;
      }>;
    };
    financeMetrics?: {
      incomingFundingVolumePaise: string;
      outgoingTransferVolumePaise: string;
      refundedCount: number;
      refundedVolumePaise: string;
      reversedCount: number;
      reversedVolumePaise: string;
      activeHoldsCount: number;
      activeHoldsPaise: string;
      pendingSettlements: number;
    };
    platformMetrics?: {
      totalUsers: number;
      activeUsers: number;
      disabledUsers: number;
      activeSessions: number;
      auditEvents24h: number;
      roleBreakdown: Array<{ role: string; count: number }>;
    };
    recentActivity?: Array<{
      id: string;
      reference: string;
      transactionType: string;
      status: string;
      amountPaise: string;
      sourceWalletCode: string | null;
      destinationWalletCode: string;
      createdAt: string;
    }>;
  };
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

interface FeeCalculationResult {
  fee_paise: string;
  net_amount_paise: string;
  total_debit_paise: string;
  fee_inr: string;
  rounding_policy: string;
}

interface InterestCalculationResult {
  interest_paise: string;
  maturity_paise: string;
  interest_inr: string;
  day_count_convention: string;
  rounding_policy: string;
}

function FinancialCalculatorPanel() {
  const [amountRupees, setAmountRupees] = React.useState("1000.00");
  const [feePct, setFeePct] = React.useState("1.5");
  const [days, setDays] = React.useState("90");
  const [ratePct, setRatePct] = React.useState("6.5");
  const [principalPaiseSubmitted, setPrincipalPaiseSubmitted] = React.useState("100000");
  const [feeResult, setFeeResult] = React.useState<FeeCalculationResult | null>(null);
  const [interestResult, setInterestResult] = React.useState<InterestCalculationResult | null>(null);
  const [calcError, setCalcError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function runCalculations(e: React.FormEvent) {
    e.preventDefault();
    setCalcError(null);
    const paiseStr = parseRupeesToPaise(amountRupees);
    if (!paiseStr) {
      setCalcError("Enter a valid positive INR principal amount (e.g. 1000.00).");
      return;
    }
    const amountPaiseNum = Number(paiseStr);
    if (!Number.isSafeInteger(amountPaiseNum)) {
      setCalcError("Principal amount exceeds calculator range.");
      return;
    }
    const feeBpsStr = parsePercentageToBps(feePct);
    if (feeBpsStr === null) {
      setCalcError(
        "Enter a valid transaction fee percentage with up to 2 decimal places (0% to 50%, e.g. 1.5%)."
      );
      return;
    }
    if (!/^\d+(\.\d{1,4})?$/.test(ratePct.trim()) || Number(ratePct.trim()) > 50) {
      setCalcError("Enter a valid annual interest rate between 0% and 50%.");
      return;
    }
    const daysNum = Number(days);
    if (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 3660) {
      setCalcError("Duration must be a whole number of days between 1 and 3660.");
      return;
    }

    setBusy(true);
    try {
      const [feeRes, intRes] = await Promise.all([
        apiRequest<FeeCalculationResult>("/api/v1/calculations/fee", {
          method: "POST",
          body: JSON.stringify({
            amountPaise: amountPaiseNum,
            feeBps: feeBpsStr,
            fixedFeePaise: 0,
            roundingMode: "ROUND_HALF_EVEN",
          }),
        }),
        apiRequest<InterestCalculationResult>("/api/v1/calculations/interest", {
          method: "POST",
          body: JSON.stringify({
            principalPaise: amountPaiseNum,
            annualRatePct: ratePct.trim(),
            days: daysNum,
            dayCountConvention: "ACT/365",
            compounding: "simple",
            roundingMode: "ROUND_HALF_EVEN",
          }),
        }),
      ]);
      setPrincipalPaiseSubmitted(paiseStr);
      setFeeResult(feeRes);
      setInterestResult(intRes);
    } catch (err) {
      setCalcError(
        err instanceof Error
          ? err.message
          : "Unable to complete financial calculation right now. Please try again."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-[#0f2942]" />
          <div>
            <CardTitle>Financial Calculator</CardTitle>
            <CardDescription>
              Estimate transaction fees and interest for simulated financial transactions.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={(e) => void runCalculations(e)} className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="sim-amount">Principal Amount (₹)</Label>
            <Input
              id="sim-amount"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-fee-pct">Transaction Fee (%)</Label>
            <Input id="sim-fee-pct" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-rate">Annual Interest Rate (%)</Label>
            <Input id="sim-rate" value={ratePct} onChange={(e) => setRatePct(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-days">Duration (Days)</Label>
            <Input id="sim-days" value={days} onChange={(e) => setDays(e.target.value)} />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "Calculating..." : "Calculate"}
          </Button>
        </form>

        {calcError ? (
          <p role="alert" className="text-sm text-rose-600">
            {calcError}
          </p>
        ) : null}

        {feeResult && interestResult ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Principal Amount</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {formatInrFromPaise(principalPaiseSubmitted)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Estimated Transaction Fee</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {formatInrFromPaise(feeResult.fee_paise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Net after fee: {formatInrFromPaise(feeResult.net_amount_paise)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">
                Estimated Interest ({interestResult.day_count_convention})
              </p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {formatInrFromPaise(interestResult.interest_paise)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Total Amount Including Interest</p>
              <p className="mt-1 text-base font-semibold text-[#0f2942]">
                {formatInrFromPaise(interestResult.maturity_paise)}
              </p>
            </div>
          </div>
        ) : null}

        <p className="text-xs text-slate-500">
          For estimation purposes only. No funds will be deducted or credited.
        </p>
      </CardContent>
    </Card>
  );
}

export default function OperationsOverviewPage() {
  const { data: user, isLoading: authLoading } = useAuth();
  const role = user?.role;
  const roleConfig = getRoleConfig(role);

  const overviewQuery = useQuery({
    queryKey: ["ops-overview", role],
    queryFn: () => apiRequest<OverviewResponse>("/api/v1/operations/overview"),
    enabled: Boolean(user),
  });

  const readinessQuery = useQuery({
    queryKey: ["platform-ready"],
    queryFn: () => apiRequest<ReadinessResponse>("/ready"),
    enabled: role === "platform_admin",
  });

  if (authLoading || !user || overviewQuery.isLoading) {
    return <p className="text-sm text-slate-600">Loading {roleConfig.consoleTitle.toLowerCase()}...</p>;
  }

  if (overviewQuery.isError) {
    return (
      <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        {overviewQuery.error instanceof Error
          ? overviewQuery.error.message
          : "Unable to load console overview."}
      </div>
    );
  }

  const overview = overviewQuery.data?.overview;

  if (role === "platform_admin" && overview?.platformMetrics) {
    const pm = overview.platformMetrics;
    const ready = readinessQuery.data;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Platform Overview</h2>
            <p className="text-sm text-slate-600">
              Identity, RBAC roles, active sessions, security audit telemetry, and live system readiness.
            </p>
          </div>
          <Link
            href="/operations/admin"
            className="inline-flex items-center gap-1 rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
          >
            Manage Users &amp; Roles <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Total Registered Users</CardDescription>
              <CardTitle className="text-2xl">{pm.totalUsers}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">
                {pm.activeUsers} active • {pm.disabledUsers} disabled
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Active Refresh Sessions</CardDescription>
              <CardTitle className="text-2xl">{pm.activeSessions}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">Unexpired revocable sessions</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Audit Events (24h)</CardDescription>
              <CardTitle className="text-2xl">{pm.auditEvents24h}</CardTitle>
            </CardHeader>
            <CardContent>
              <Link href="/operations/audit" className="text-xs font-medium text-[#0f2942] hover:underline">
                View security audit trail
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Platform Readiness</CardDescription>
              <CardTitle className="text-2xl">
                {readinessQuery.isLoading ? "Checking..." : ready?.status === "ready" ? "Healthy" : "Degraded"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">
                DB: {ready?.dependencies?.postgres?.status === "ok" ? "OK" : "-"} • Redis:{" "}
                {ready?.dependencies?.redis?.status === "ok" ? "OK" : "-"} • Python:{" "}
                {ready?.dependencies?.analytics?.status === "ok" ? "OK" : "-"}
              </p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-[#0f2942]" /> Role Allocation Breakdown
            </CardTitle>
            <CardDescription>
              Least-privilege distribution across customer and staff roles. Platform Admin does not access ledger mutations.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-5">
            {pm.roleBreakdown.map((entry) => (
              <div key={entry.role} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  {entry.role.replace("_", " ")}
                </p>
                <p className="mt-1 text-xl font-semibold text-slate-900">{entry.count}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (role === "support_agent" && overview?.supportMetrics) {
    const sm = overview.supportMetrics;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Support Agent Overview</h2>
            <p className="text-sm text-slate-600">
              Customer assistance, dispute lifecycle ownership, and read-only transaction/customer lookup.
            </p>
          </div>
          <Link
            href="/operations/disputes"
            className="inline-flex items-center gap-1 rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
          >
            Open Dispute Queue <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Open Disputes</CardDescription>
              <CardTitle className="text-2xl text-amber-700">{sm.openDisputes}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">Awaiting agent triage</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>In Review</CardDescription>
              <CardTitle className="text-2xl text-sky-700">{sm.inReviewDisputes}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">Active customer investigations</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Resolved / Rejected</CardDescription>
              <CardTitle className="text-2xl text-emerald-700">
                {sm.resolvedDisputes + sm.rejectedDisputes}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">
                {sm.resolvedDisputes} resolved • {sm.rejectedDisputes} rejected
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Customer Profiles</CardDescription>
              <CardTitle className="text-2xl">{overview.totalCustomers ?? 0}</CardTitle>
            </CardHeader>
            <CardContent>
              <Link href="/operations/customers" className="text-xs font-medium text-[#0f2942] hover:underline">
                Open Customer Lookup
              </Link>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert className="h-4 w-4 text-[#0f2942]" /> Recent Dispute Cases
            </CardTitle>
            <CardDescription>Latest disputes raised by customers.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100">
            {(overview.recentDisputes ?? []).length === 0 ? (
              <p className="py-4 text-sm text-slate-500">No disputes recorded yet.</p>
            ) : (
              overview.recentDisputes?.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">
                      {d.disputeReference} • {d.customerName}
                    </p>
                    <p className="text-xs text-slate-500">Tx Ref: {d.transactionReference}</p>
                  </div>
                  <DisputeStatusBadge status={d.status} />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (role === "operations_analyst" && overview?.analystMetrics) {
    const am = overview.analystMetrics;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Operations Analyst Overview</h2>
            <p className="text-sm text-slate-600">
              Transaction throughput, payment velocity, risk alerts, settlement monitoring, and ledger verification.
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href="/operations/risk-alerts"
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Review Risk Alerts
            </Link>
            <Link
              href="/operations/reports"
              className="rounded-lg bg-[#0f2942] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
            >
              View Reports &amp; Charts
            </Link>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Completion Success Rate</CardDescription>
              <CardTitle className="text-2xl text-emerald-700">{am.successRatePct}%</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">
                {overview.completedTransactions} of {overview.totalTransactions} transactions
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Open Risk Alerts</CardDescription>
              <CardTitle className="text-2xl text-amber-700">{am.openRiskAlerts}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">{am.highRiskAlerts} high/critical severity</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Settlement Queue</CardDescription>
              <CardTitle className="text-2xl">{am.pendingSettlements}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">{am.failedSettlements} failed settlements</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>24h Payment Velocity</CardDescription>
              <CardTitle className="text-2xl">{am.last24hTransactions}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">
                {overview.failedTransactions} failed • {overview.openDisputes} open disputes
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <AlertTriangle className="h-4 w-4 text-amber-600" /> Recent Risk Alerts
              </CardTitle>
              <CardDescription>Rule-based transaction risk triage signals.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-slate-100">
              {am.recentRiskAlerts.length === 0 ? (
                <p className="py-4 text-sm text-slate-500">No risk alerts recorded.</p>
              ) : (
                am.recentRiskAlerts.map((alert) => (
                  <div key={alert.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-slate-900">{alert.ruleCode}</p>
                      <p className="text-xs text-slate-500">Severity: {alert.severity}</p>
                    </div>
                    <Badge variant="outline">{alert.status}</Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-[#0f2942]" /> Recent Transactions
              </CardTitle>
              <CardDescription>Latest monitored payment flows (read-only monitoring).</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-slate-100">
              {(overview.recentActivity ?? []).map((tx) => (
                <div key={tx.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">{tx.reference}</p>
                    <p className="text-xs text-slate-500">
                      {tx.sourceWalletCode ?? "FUNDING"} -&gt; {tx.destinationWalletCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {formatInrFromPaise(tx.amountPaise)}
                    </span>
                    <TransactionStatusBadge status={tx.status} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const fm = overview?.financeMetrics;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Finance Administration Overview</h2>
          <p className="text-sm text-slate-600">
            Double-entry treasury flows, refunds, reversals, holds, settlements, and financial estimation tools.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/operations/adjustments"
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Refunds &amp; Reversals
          </Link>
          <Link
            href="/operations/finance"
            className="rounded-lg bg-[#0f2942] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
          >
            Holds &amp; Reconciliation
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Gross Completed Volume</CardDescription>
            <CardTitle className="text-2xl">
              {formatInrFromPaise(overview?.totalVolumePaise ?? "0")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              {overview?.completedTransactions ?? 0} completed • {overview?.failedTransactions ?? 0} failed
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Funding vs Transfers</CardDescription>
            <CardTitle className="text-lg">
              {formatInrFromPaise(fm?.incomingFundingVolumePaise ?? "0")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              Transfers: {formatInrFromPaise(fm?.outgoingTransferVolumePaise ?? "0")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Refunds &amp; Reversals</CardDescription>
            <CardTitle className="text-lg">
              {formatInrFromPaise(
                (
                  BigInt(fm?.refundedVolumePaise ?? "0") + BigInt(fm?.reversedVolumePaise ?? "0")
                ).toString()
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              {fm?.refundedCount ?? 0} refunds • {fm?.reversedCount ?? 0} reversals
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active Holds &amp; Settlements</CardDescription>
            <CardTitle className="text-lg">
              {formatInrFromPaise(fm?.activeHoldsPaise ?? "0")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              {fm?.activeHoldsCount ?? 0} holds • {fm?.pendingSettlements ?? 0} pending settlements
            </p>
          </CardContent>
        </Card>
      </div>

      <FinancialCalculatorPanel />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="h-4 w-4 text-[#0f2942]" /> Recent Ledger Transactions
          </CardTitle>
          <CardDescription>
            Latest customer funding and transfer events eligible for settlement, refund, or reversal review.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(overview?.recentActivity ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No transactions recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {overview?.recentActivity?.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">{item.reference}</p>
                    <p className="text-xs text-slate-500">
                      {item.transactionType.toUpperCase()} • {item.sourceWalletCode ?? "FUNDING"} -&gt;{" "}
                      {item.destinationWalletCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-slate-900">
                      {formatInrFromPaise(item.amountPaise)}
                    </span>
                    <TransactionStatusBadge status={item.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
