"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, History, Landmark, Lock, Scale, Wallet } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise, parseRupeesToPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface HoldItem {
  id: string;
  holdReference: string;
  accountId: string;
  walletId: string;
  walletCode: string;
  destinationWalletId: string | null;
  destinationWalletCode: string | null;
  amountPaise: string;
  status: "active" | "captured" | "released" | "expired";
  reason: string | null;
  expiresAt: string | null;
  captureTransactionId: string | null;
  capturedAt: string | null;
  releasedAt: string | null;
  expiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SettlementItem {
  id: string;
  settlementReference: string;
  transactionId: string;
  transactionReference: string;
  amountPaise: string;
  currency: string;
  status: "pending" | "processing" | "settled" | "failed" | "cancelled";
  settlementChannel: string;
  failureReason: string | null;
  settledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ReconciledAccountRow {
  accountId: string;
  code: string | null;
  accountType: string;
  normalBalance: string;
  currency: string;
  cachedBalancePaise: string;
  ledgerDerivedBalancePaise: string;
  cachedHeldBalancePaise: string;
  activeHoldsSumPaise: string;
  availableBalancePaise: string;
  balanceMatches: boolean;
  holdsMatch: boolean;
}

interface ReconciliationReport {
  simulatedPlatform: true;
  isBalanced: boolean;
  totalDebitsPaise: string;
  totalCreditsPaise: string;
  globalLedgerMatches: boolean;
  accountCount: number;
  mismatchCount: number;
  accounts: ReconciledAccountRow[];
}

interface OperationalAuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorRole: string;
  createdAt: string;
}

interface CustomerWalletOption {
  id: string;
  fullName: string;
  walletId: string | null;
  walletCode: string | null;
  balancePaise: string | null;
  heldBalancePaise: string | null;
}

interface OpsTxOption {
  id: string;
  reference: string;
  transactionType: string;
  status: string;
  amountPaise: string;
  sender: { walletCode: string; name: string };
  receiver: { walletCode: string; name: string };
}

function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function OperationsFinancePage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const queryClient = useQueryClient();

  const [banner, setBanner] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const [selectedWalletId, setSelectedWalletId] = React.useState("");
  const [destWalletCode, setDestWalletCode] = React.useState("");
  const [holdRupees, setHoldRupees] = React.useState("250.00");
  const [holdReason, setHoldReason] = React.useState("Compliance escrow review");
  const [expiryMinutes, setExpiryMinutes] = React.useState("");

  const [captureDestinations, setCaptureDestinations] = React.useState<Record<string, string>>({});
  const [selectedTxId, setSelectedTxId] = React.useState("");
  const [failureReasons, setFailureReasons] = React.useState<Record<string, string>>({});

  const holdsQuery = useQuery({
    queryKey: ["ops-holds"],
    enabled: Boolean(user && perms.canViewHolds),
    queryFn: () => apiRequest<{ holds: HoldItem[] }>("/api/v1/holds?limit=25").then((r) => r.holds),
  });

  const settlementsQuery = useQuery({
    queryKey: ["ops-settlements"],
    enabled: Boolean(user && perms.canViewSettlements),
    queryFn: () =>
      apiRequest<{ settlements: SettlementItem[] }>("/api/v1/settlements?limit=25").then(
        (r) => r.settlements
      ),
  });

  const reconQuery = useQuery({
    queryKey: ["ops-reconciliation"],
    enabled: Boolean(user && perms.canViewReconciliation),
    queryFn: () => apiRequest<ReconciliationReport>("/api/v1/reconciliation"),
  });

  const opsAuditQuery = useQuery({
    queryKey: ["ops-operational-audit"],
    enabled: Boolean(user && perms.canViewOperationalAudit),
    queryFn: () =>
      apiRequest<{ auditLogs: OperationalAuditRow[] }>("/api/v1/operations/audit-logs?limit=20").then(
        (r) => r.auditLogs
      ),
  });

  const customersQuery = useQuery({
    queryKey: ["ops-finance-customers"],
    enabled: Boolean(user && perms.canViewCustomers),
    queryFn: () =>
      apiRequest<{ customers: CustomerWalletOption[] }>("/api/v1/operations/customers").then(
        (r) => r.customers
      ),
  });

  const eligibleTxQuery = useQuery({
    queryKey: ["ops-finance-settlement-txs"],
    enabled: Boolean(user && perms.canManageSettlements),
    queryFn: () =>
      apiRequest<{ transactions: OpsTxOption[] }>(
        "/api/v1/operations/transactions?status=completed&limit=50"
      ).then((r) => r.transactions.filter((tx) => tx.transactionType === "transfer")),
  });

  const createHoldMutation = useMutation({
    mutationFn: (payload: {
      walletId: string;
      destinationWalletCode?: string;
      amountPaise: string;
      reason: string;
      expiresAt?: string;
      idempotencyKey: string;
    }) =>
      apiRequest("/api/v1/holds", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setErrorMsg(null);
      setBanner("Funds hold placed and held balance updated atomically.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-holds"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-reconciliation"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-finance-customers"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-operational-audit"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to create hold");
    },
  });

  const holdActionMutation = useMutation({
    mutationFn: ({
      holdId,
      action,
      destinationWalletCode,
    }: {
      holdId: string;
      action: "release" | "capture" | "expire";
      destinationWalletCode?: string;
    }) =>
      apiRequest(`/api/v1/holds/${holdId}/${action}`, {
        method: "POST",
        body: JSON.stringify(
          action === "capture"
            ? {
                ...(destinationWalletCode?.trim()
                  ? { destinationWalletCode: destinationWalletCode.trim().toUpperCase() }
                  : {}),
                description: "Finance Admin hold capture",
              }
            : { reason: `Finance Admin ${action} action` }
        ),
      }),
    onSuccess: async (_data, vars) => {
      setErrorMsg(null);
      setBanner(`Hold ${vars.action} completed cleanly.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-holds"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-reconciliation"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-finance-customers"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-operational-audit"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Hold transition failed");
    },
  });

  const createSettlementMutation = useMutation({
    mutationFn: (payload: { transactionId: string; idempotencyKey: string }) =>
      apiRequest("/api/v1/settlements", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setErrorMsg(null);
      setSelectedTxId("");
      setBanner("Internal simulated settlement record created.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-settlements"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-operational-audit"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Unable to create settlement record");
    },
  });

  const settlementTransitionMutation = useMutation({
    mutationFn: ({
      settlementId,
      status,
      failureReason,
    }: {
      settlementId: string;
      status: "processing" | "settled" | "failed" | "cancelled";
      failureReason?: string;
    }) =>
      apiRequest(`/api/v1/settlements/${settlementId}/transition`, {
        method: "POST",
        body: JSON.stringify({
          status,
          ...(failureReason?.trim() ? { failureReason: failureReason.trim() } : {}),
        }),
      }),
    onSuccess: async (_data, vars) => {
      setErrorMsg(null);
      setBanner(`Settlement transitioned to '${vars.status}'.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-settlements"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-operational-audit"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Settlement transition failed");
    },
  });

  if (user && !perms.canViewReconciliation) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Holds, settlements, and ledger reconciliation controls are restricted to Operations Analysts and Finance Administrators."
      />
    );
  }

  const settledTxIds = new Set((settlementsQuery.data ?? []).map((s) => s.transactionId));
  const unsettlementTransferOptions = (eligibleTxQuery.data ?? []).filter(
    (tx) => !settledTxIds.has(tx.id)
  );

  function handlePlaceHold(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const walletId =
      selectedWalletId || customersQuery.data?.find((c) => c.walletId)?.walletId || "";
    const amountPaise = parseRupeesToPaise(holdRupees);
    if (!walletId) {
      setErrorMsg("Select a customer wallet.");
      return;
    }
    if (!amountPaise) {
      setErrorMsg("Enter a valid positive hold amount in INR.");
      return;
    }

    let expiresAt: string | undefined;
    if (expiryMinutes) {
      const mins = Number(expiryMinutes);
      if (Number.isFinite(mins) && mins > 0) {
        expiresAt = new Date(Date.now() + mins * 60_000).toISOString();
      }
    }

    createHoldMutation.mutate({
      walletId,
      ...(destWalletCode.trim()
        ? { destinationWalletCode: destWalletCode.trim().toUpperCase() }
        : {}),
      amountPaise,
      reason: holdReason.trim() || "Finance review hold",
      ...(expiresAt ? { expiresAt } : {}),
      idempotencyKey: generateIdempotencyKey("hold"),
    });
  }

  function handleCreateSettlement(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const txId = selectedTxId || unsettlementTransferOptions[0]?.id || "";
    if (!txId) {
      setErrorMsg("Select a completed transfer transaction without an existing settlement.");
      return;
    }
    createSettlementMutation.mutate({
      transactionId: txId,
      idempotencyKey: generateIdempotencyKey("stl"),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">
            {perms.canManageHolds
              ? "Holds, Settlements & Reconciliation"
              : "Reconciliation, Holds & Settlements (Read-Only)"}
          </h1>
          <p className="text-sm text-slate-600">
            {perms.canManageHolds
              ? "Manage fund holds, simulated settlement transitions, customer available balances, and double-entry reconciliation."
              : "Monitor customer balances, active holds, settlement queues, and ledger balance invariants."}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void reconQuery.refetch()}>
          Run Reconciliation Check
        </Button>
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

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Scale className="h-4 w-4 text-[#0f2942]" /> Ledger Reconciliation Invariant
          </CardTitle>
          <CardDescription>
            Verifies every account&apos;s cached balance and held balance match immutable ledger entries and active holds.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {reconQuery.isLoading ? (
            <p className="text-sm text-slate-500">Reconciling ledger accounts...</p>
          ) : reconQuery.isError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              {reconQuery.error instanceof Error
                ? reconQuery.error.message
                : "Reconciliation check failed."}
            </div>
          ) : reconQuery.data ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge variant={reconQuery.data.isBalanced ? "success" : "destructive"}>
                    {reconQuery.data.isBalanced ? "BALANCED" : "MISMATCH DETECTED"}
                  </Badge>
                  <span className="text-sm text-slate-700">
                    Checked {reconQuery.data.accountCount} accounts • {reconQuery.data.mismatchCount}{" "}
                    mismatched
                  </span>
                </div>
                <span className="text-xs text-slate-500">
                  Debits: {formatInrFromPaise(reconQuery.data.totalDebitsPaise)} • Credits:{" "}
                  {formatInrFromPaise(reconQuery.data.totalCreditsPaise)}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[660px] text-left text-xs">
                  <thead className="border-b border-slate-200 uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3 text-right">Total Balance</th>
                      <th className="py-2 pr-3 text-right">Held Balance</th>
                      <th className="py-2 pr-3 text-right">Available Balance</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reconQuery.data.accounts.map((acct) => (
                      <tr key={acct.accountId}>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                          {acct.code ?? acct.accountId.slice(0, 8)}
                        </td>
                        <td className="py-2 pr-3 capitalize text-slate-600">
                          {acct.accountType.replace("_", " ")}
                        </td>
                        <td className="py-2 pr-3 text-right font-medium text-slate-900">
                          {formatInrFromPaise(acct.cachedBalancePaise)}
                        </td>
                        <td className="py-2 pr-3 text-right text-amber-700">
                          {formatInrFromPaise(acct.cachedHeldBalancePaise)}
                        </td>
                        <td className="py-2 pr-3 text-right font-semibold text-emerald-700">
                          {formatInrFromPaise(acct.availableBalancePaise)}
                        </td>
                        <td className="py-2 text-right">
                          <Badge
                            variant={acct.balanceMatches && acct.holdsMatch ? "success" : "destructive"}
                          >
                            {acct.balanceMatches && acct.holdsMatch ? "Matched" : "Mismatch"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {customersQuery.data && customersQuery.data.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Wallet className="h-4 w-4 text-[#0f2942]" /> Customer Wallet Balances
            </CardTitle>
            <CardDescription>
              Live Total Balance, Held Balance, and Available Spendable Balance per customer wallet.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-slate-200 uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Wallet Code</th>
                  <th className="py-2 pr-3 text-right">Total Balance</th>
                  <th className="py-2 pr-3 text-right">Held Balance</th>
                  <th className="py-2 text-right">Available Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customersQuery.data
                  .filter((c) => c.walletId)
                  .map((c) => {
                    const total = BigInt(c.balancePaise ?? "0");
                    const held = BigInt(c.heldBalancePaise ?? "0");
                    const avail = total - held;
                    return (
                      <tr key={c.id}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{c.fullName}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700">{c.walletCode}</td>
                        <td className="py-2 pr-3 text-right font-medium text-slate-900">
                          {formatInrFromPaise(total)}
                        </td>
                        <td className="py-2 pr-3 text-right text-amber-700">
                          {formatInrFromPaise(held)}
                        </td>
                        <td className="py-2 text-right font-semibold text-emerald-700">
                          {formatInrFromPaise(avail)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {perms.canManageHolds ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="h-4 w-4 text-[#0f2942]" /> Place New Funds Hold
              </CardTitle>
              <CardDescription>
                Reserves available customer funds immediately within an atomic ledger transaction.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePlaceHold} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="hold-wallet">Source Customer Wallet</Label>
                    <select
                      id="hold-wallet"
                      value={selectedWalletId}
                      onChange={(e) => setSelectedWalletId(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
                    >
                      <option value="">Select wallet...</option>
                      {(customersQuery.data ?? [])
                        .filter((c) => c.walletId)
                        .map((c) => {
                          const total = BigInt(c.balancePaise ?? "0");
                          const held = BigInt(c.heldBalancePaise ?? "0");
                          return (
                            <option key={c.walletId!} value={c.walletId!}>
                              {c.walletCode} ({c.fullName}) — Avail {formatInrFromPaise(total - held)}
                            </option>
                          );
                        })}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="hold-dest">Destination Wallet Code (Optional)</Label>
                    <Input
                      id="hold-dest"
                      placeholder="e.g. FCW-100002"
                      value={destWalletCode}
                      onChange={(e) => setDestWalletCode(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="hold-amount">Amount (INR)</Label>
                    <Input
                      id="hold-amount"
                      value={holdRupees}
                      onChange={(e) => setHoldRupees(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="hold-expiry">Expires In</Label>
                    <select
                      id="hold-expiry"
                      value={expiryMinutes}
                      onChange={(e) => setExpiryMinutes(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
                    >
                      <option value="">No expiry</option>
                      <option value="5">5 minutes</option>
                      <option value="60">60 minutes</option>
                      <option value="1440">24 hours</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="hold-reason">Reason</Label>
                    <Input
                      id="hold-reason"
                      value={holdReason}
                      onChange={(e) => setHoldReason(e.target.value)}
                    />
                  </div>
                </div>

                <Button type="submit" disabled={createHoldMutation.isPending}>
                  {createHoldMutation.isPending ? "Placing Hold..." : "Create Hold"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Landmark className="h-4 w-4 text-[#0f2942]" /> Create Settlement Tracking
              </CardTitle>
              <CardDescription>
                Queue an internal simulated settlement record for a completed transfer transaction.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateSettlement} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="settlement-tx">Eligible Completed Transfer</Label>
                  <select
                    id="settlement-tx"
                    value={selectedTxId}
                    onChange={(e) => setSelectedTxId(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
                  >
                    <option value="">Select completed transfer...</option>
                    {unsettlementTransferOptions.map((tx) => (
                      <option key={tx.id} value={tx.id}>
                        {tx.reference} — {formatInrFromPaise(tx.amountPaise)} ({tx.sender.walletCode} -&gt;{" "}
                        {tx.receiver.walletCode})
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type="submit"
                  disabled={
                    createSettlementMutation.isPending || unsettlementTransferOptions.length === 0
                  }
                >
                  {createSettlementMutation.isPending ? "Creating..." : "Create Settlement"}
                </Button>
                {unsettlementTransferOptions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    All recent completed transfers already have settlement records.
                  </p>
                ) : null}
              </form>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Holds</CardTitle>
            <CardDescription>Active and historical customer fund holds with lifecycle timestamps.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {holdsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading holds...</p>
            ) : holdsQuery.isError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {holdsQuery.error instanceof Error ? holdsQuery.error.message : "Failed to load holds."}
              </div>
            ) : (holdsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No holds recorded.</p>
            ) : (
              holdsQuery.data?.map((h) => (
                <div key={h.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#0f2942]">
                      {h.holdReference}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{formatInrFromPaise(h.amountPaise)}</span>
                      <Badge
                        variant={
                          h.status === "active"
                            ? "warning"
                            : h.status === "captured"
                            ? "success"
                            : "outline"
                        }
                      >
                        {h.status}
                      </Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Wallet {h.walletCode}
                    {h.destinationWalletCode ? ` -> ${h.destinationWalletCode}` : ""}
                    {h.reason ? ` • ${h.reason}` : ""}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Created: {new Date(h.createdAt).toLocaleString()}
                    {h.expiresAt ? ` • Expires: ${new Date(h.expiresAt).toLocaleString()}` : ""}
                    {h.capturedAt ? ` • Captured: ${new Date(h.capturedAt).toLocaleString()}` : ""}
                    {h.releasedAt ? ` • Released: ${new Date(h.releasedAt).toLocaleString()}` : ""}
                    {h.expiredAt ? ` • Expired: ${new Date(h.expiredAt).toLocaleString()}` : ""}
                  </p>
                  {perms.canManageHolds && h.status === "active" ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={holdActionMutation.isPending}
                        onClick={() => holdActionMutation.mutate({ holdId: h.id, action: "release" })}
                      >
                        Release Hold
                      </Button>
                      {!h.destinationWalletCode ? (
                        <Input
                          aria-label={`Capture destination wallet for ${h.holdReference}`}
                          placeholder="Dest wallet (e.g. FCW-100002)"
                          value={captureDestinations[h.id] ?? ""}
                          onChange={(e) =>
                            setCaptureDestinations((prev) => ({ ...prev, [h.id]: e.target.value }))
                          }
                          className="h-8 w-44 text-xs"
                        />
                      ) : null}
                      <Button
                        size="sm"
                        disabled={
                          holdActionMutation.isPending ||
                          (!h.destinationWalletCode && !(captureDestinations[h.id] ?? "").trim())
                        }
                        onClick={() =>
                          holdActionMutation.mutate({
                            holdId: h.id,
                            action: "capture",
                            destinationWalletCode:
                              h.destinationWalletCode ?? captureDestinations[h.id],
                          })
                        }
                      >
                        Capture Hold
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={holdActionMutation.isPending}
                        onClick={() => holdActionMutation.mutate({ holdId: h.id, action: "expire" })}
                      >
                        Expire Hold
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Landmark className="h-4 w-4 text-[#0f2942]" /> Settlements Queue
            </CardTitle>
            <CardDescription>
              Simulated internal settlement state machine with references, linked transactions, and timestamps.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {settlementsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading settlements...</p>
            ) : settlementsQuery.isError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {settlementsQuery.error instanceof Error
                  ? settlementsQuery.error.message
                  : "Failed to load settlements."}
              </div>
            ) : (settlementsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No settlements queued.</p>
            ) : (
              settlementsQuery.data?.map((s) => (
                <div key={s.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#0f2942]">
                      {s.settlementReference}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{formatInrFromPaise(s.amountPaise)}</span>
                      <Badge
                        variant={
                          s.status === "settled"
                            ? "success"
                            : s.status === "failed"
                            ? "destructive"
                            : s.status === "processing"
                            ? "warning"
                            : "outline"
                        }
                      >
                        {s.status}
                      </Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Tx: <span className="font-mono">{s.transactionReference}</span> • Channel:{" "}
                    {s.settlementChannel}
                  </p>
                  {s.failureReason ? (
                    <p className="mt-1 text-xs text-rose-700">Failure reason: {s.failureReason}</p>
                  ) : null}
                  <p className="mt-1 text-[11px] text-slate-500">
                    Created: {new Date(s.createdAt).toLocaleString()}
                    {s.settledAt ? ` • Settled: ${new Date(s.settledAt).toLocaleString()}` : ""}
                    {!s.settledAt ? ` • Updated: ${new Date(s.updatedAt).toLocaleString()}` : ""}
                  </p>
                  {perms.canManageSettlements && s.status === "pending" ? (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={settlementTransitionMutation.isPending}
                        onClick={() =>
                          settlementTransitionMutation.mutate({
                            settlementId: s.id,
                            status: "processing",
                          })
                        }
                      >
                        Start Processing
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={settlementTransitionMutation.isPending}
                        onClick={() =>
                          settlementTransitionMutation.mutate({
                            settlementId: s.id,
                            status: "cancelled",
                          })
                        }
                      >
                        Cancel Settlement
                      </Button>
                    </div>
                  ) : null}
                  {perms.canManageSettlements && s.status === "processing" ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        disabled={settlementTransitionMutation.isPending}
                        onClick={() =>
                          settlementTransitionMutation.mutate({
                            settlementId: s.id,
                            status: "settled",
                          })
                        }
                      >
                        Mark Settled
                      </Button>
                      <Input
                        aria-label={`Failure reason for ${s.settlementReference}`}
                        placeholder="Failure reason (optional)"
                        value={failureReasons[s.id] ?? ""}
                        onChange={(e) =>
                          setFailureReasons((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        className="h-8 w-44 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={settlementTransitionMutation.isPending}
                        onClick={() =>
                          settlementTransitionMutation.mutate({
                            settlementId: s.id,
                            status: "failed",
                            failureReason:
                              failureReasons[s.id]?.trim() || "Simulated settlement timeout",
                          })
                        }
                      >
                        Mark Failed
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-[#0f2942]" /> Scoped Financial Audit Activity
          </CardTitle>
          <CardDescription>
            Operational and ledger event history (security/session admin events excluded).
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {opsAuditQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading financial audit log...</p>
          ) : opsAuditQuery.isError ? (
            <p role="alert" className="text-sm text-rose-600">
              {opsAuditQuery.error instanceof Error
                ? opsAuditQuery.error.message
                : "Failed to load operational audit log."}
            </p>
          ) : (opsAuditQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No financial audit events found.</p>
          ) : (
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-slate-200 uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Time (UTC)</th>
                  <th className="py-2 pr-4">Actor Role</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {opsAuditQuery.data?.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-4 text-slate-500">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2 pr-4 capitalize text-slate-700">
                      {row.actorRole.replace("_", " ")}
                    </td>
                    <td className="py-2 pr-4 font-mono font-semibold text-[#0f2942]">{row.action}</td>
                    <td className="py-2 text-slate-600">{row.entityType}</td>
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
