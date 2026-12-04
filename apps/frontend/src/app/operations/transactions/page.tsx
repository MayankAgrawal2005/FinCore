"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Eye, RotateCcw, Search, Undo2, X } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { TransactionStatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise, parseRupeesToPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface OpsTransaction {
  id: string;
  reference: string;
  transactionType: string;
  status: string;
  amountPaise: string;
  currency: string;
  description: string | null;
  failureReason: string | null;
  refundedPaise: string;
  isReversed: boolean;
  sender: { walletCode: string; name: string };
  receiver: { walletCode: string; name: string };
  createdAt: string;
}

interface OpsTransactionsResponse {
  transactions: OpsTransaction[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function paiseToRupeesInput(paiseInput: string): string {
  const value = BigInt(paiseInput || "0");
  const rupees = value / BigInt(100);
  const paise = value % BigInt(100);
  return `${rupees.toString()}.${paise.toString().padStart(2, "0")}`;
}

function generateKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function OperationsTransactionsPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const isFinanceAdmin = perms.canRefundOrReverse;
  const queryClient = useQueryClient();

  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [selectedTx, setSelectedTx] = React.useState<OpsTransaction | null>(null);

  const [refundTarget, setRefundTarget] = React.useState<OpsTransaction | null>(null);
  const [refundAmountInr, setRefundAmountInr] = React.useState("");
  const [refundReason, setRefundReason] = React.useState("");
  const [refundKey, setRefundKey] = React.useState("");

  const [reverseTarget, setReverseTarget] = React.useState<OpsTransaction | null>(null);
  const [reverseReason, setReverseReason] = React.useState("");
  const [reverseKey, setReverseKey] = React.useState("");

  const [dialogError, setDialogError] = React.useState<string | null>(null);
  const [actionBanner, setActionBanner] = React.useState<string | null>(null);

  const params = new URLSearchParams({ page: String(page), limit: "15" });
  if (search.trim()) params.set("search", search.trim());
  if (status) params.set("status", status);

  const txQuery = useQuery({
    queryKey: ["ops-transactions", search, status, page],
    enabled: Boolean(user && perms.canViewTransactions),
    queryFn: () => apiRequest<OpsTransactionsResponse>(`/api/v1/operations/transactions?${params.toString()}`),
  });

  const refundMutation = useMutation({
    mutationFn: (payload: { originalTransactionId: string; amountPaise: string; reason: string; idempotencyKey: string }) =>
      apiRequest<{
        simulatedPlatform: boolean;
        refund: { refundReference: string; amountPaise: string };
      }>("/api/v1/refunds", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async (data) => {
      setDialogError(null);
      setRefundTarget(null);
      setActionBanner(
        `Refund ${data.refund.refundReference} completed for ${formatInrFromPaise(data.refund.amountPaise)}.`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-transactions"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-refunds"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-overview"] }),
      ]);
    },
    onError: (err) => {
      setDialogError(err instanceof ApiError ? err.message : "Unable to process refund");
    },
  });

  const reverseMutation = useMutation({
    mutationFn: (payload: { transactionId: string; reason: string; idempotencyKey: string }) =>
      apiRequest<{
        simulatedPlatform: boolean;
        reversal: { reversalReference: string; amountPaise: string };
      }>(`/api/v1/transactions/${payload.transactionId}/reverse`, {
        method: "POST",
        body: JSON.stringify({
          reason: payload.reason,
          idempotencyKey: payload.idempotencyKey,
        }),
      }),
    onSuccess: async (data) => {
      setDialogError(null);
      setReverseTarget(null);
      setActionBanner(
        `Reversal ${data.reversal.reversalReference} completed for ${formatInrFromPaise(data.reversal.amountPaise)}.`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ops-transactions"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-reversals"] }),
        queryClient.invalidateQueries({ queryKey: ["ops-overview"] }),
      ]);
    },
    onError: (err) => {
      setDialogError(err instanceof ApiError ? err.message : "Unable to reverse transaction");
    },
  });

  function openRefundDialog(tx: OpsTransaction) {
    const remainingPaise = BigInt(tx.amountPaise) - BigInt(tx.refundedPaise || "0");
    setDialogError(null);
    setRefundTarget(tx);
    setRefundAmountInr(paiseToRupeesInput(remainingPaise.toString()));
    setRefundReason("");
    setRefundKey(generateKey("ref"));
  }

  function openReverseDialog(tx: OpsTransaction) {
    setDialogError(null);
    setReverseTarget(tx);
    setReverseReason("");
    setReverseKey(generateKey("rev"));
  }

  function handleConfirmRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;

    const amountPaise = parseRupeesToPaise(refundAmountInr);
    if (!amountPaise) {
      setDialogError("Enter a valid positive INR refund amount (up to 2 decimal places).");
      return;
    }

    const remainingPaise = BigInt(refundTarget.amountPaise) - BigInt(refundTarget.refundedPaise || "0");
    if (BigInt(amountPaise) > remainingPaise) {
      setDialogError(
        `Refund exceeds remaining refundable balance (${formatInrFromPaise(remainingPaise.toString())}).`
      );
      return;
    }

    if (refundReason.trim().length < 5) {
      setDialogError("Provide a refund reason of at least 5 characters.");
      return;
    }

    refundMutation.mutate({
      originalTransactionId: refundTarget.id,
      amountPaise,
      reason: refundReason.trim(),
      idempotencyKey: refundKey,
    });
  }

  function handleConfirmReversal(e: React.FormEvent) {
    e.preventDefault();
    if (!reverseTarget) return;

    if (reverseReason.trim().length < 5) {
      setDialogError("Provide a reversal reason of at least 5 characters.");
      return;
    }

    reverseMutation.mutate({
      transactionId: reverseTarget.id,
      reason: reverseReason.trim(),
      idempotencyKey: reverseKey,
    });
  }

  if (user && !perms.canViewTransactions) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Transaction Monitoring and customer payment records are outside the Platform Administrator boundary."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">
          {user?.role === "support_agent" ? "Transaction Lookup" : "Transaction Monitoring"}
        </h1>
        <p className="text-sm text-slate-600">
          Inspect platform simulated transactions with data-minimized sender and receiver summaries.
          {isFinanceAdmin
            ? " Finance Admin adjustment controls (refunds & reversals) are enabled."
            : " Read-only lookup and monitoring view."}
        </p>
      </div>

      {actionBanner && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{actionBanner}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setActionBanner(null)}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Search &amp; Filter</CardTitle>
          <CardDescription>Search by transaction reference or filter by status</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              aria-label="Search transaction reference"
              placeholder="Search TXN reference..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <select
            aria-label="Filter status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
          >
            <option value="">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
          </select>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-6">
          {txQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading monitored transactions...</p>
          ) : txQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              Unable to load transactions.
            </p>
          ) : !txQuery.data || txQuery.data.transactions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No transactions found.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Type</th>
                      <th className="py-2.5 pr-4">Sender</th>
                      <th className="py-2.5 pr-4">Receiver</th>
                      <th className="py-2.5 pr-4">Amount</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {txQuery.data.transactions.map((tx) => {
                      const refunded = BigInt(tx.refundedPaise || "0");
                      const original = BigInt(tx.amountPaise || "0");
                      const remaining = original - refunded;
                      const isCompletedTransfer = tx.transactionType === "transfer" && tx.status === "completed";
                      const canRefund = isFinanceAdmin && isCompletedTransfer && !tx.isReversed && remaining > BigInt(0);
                      const canReverse = isFinanceAdmin && isCompletedTransfer && !tx.isReversed && refunded === BigInt(0);

                      return (
                        <tr key={tx.id}>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-700">{tx.reference}</td>
                          <td className="py-3 pr-4 capitalize text-slate-700">{tx.transactionType}</td>
                          <td className="py-3 pr-4 text-xs text-slate-700">
                            {tx.sender.name} ({tx.sender.walletCode})
                          </td>
                          <td className="py-3 pr-4 text-xs text-slate-700">
                            {tx.receiver.name} ({tx.receiver.walletCode})
                          </td>
                          <td className="py-3 pr-4 font-medium text-slate-900">
                            {formatInrFromPaise(tx.amountPaise)}
                          </td>
                          <td className="py-3 pr-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <TransactionStatusBadge status={tx.status} />
                              {tx.isReversed && <Badge variant="destructive">Reversed</Badge>}
                              {!tx.isReversed && refunded > BigInt(0) && (
                                <Badge variant="secondary">
                                  {refunded >= original ? "Fully Refunded" : "Partial Refund"}
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="py-3 text-right">
                            <div className="flex justify-end gap-2">
                              <Button type="button" variant="outline" size="sm" onClick={() => setSelectedTx(tx)}>
                                <Eye className="h-3.5 w-3.5" />
                                View
                              </Button>
                              {canRefund && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openRefundDialog(tx)}
                                >
                                  <Undo2 className="h-3.5 w-3.5" />
                                  Refund
                                </Button>
                              )}
                              {canReverse && (
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  onClick={() => openReverseDialog(tx)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Reverse
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 text-sm text-slate-600">
                <span>
                  Page {txQuery.data.pagination.page} of {txQuery.data.pagination.totalPages} (
                  {txQuery.data.pagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page >= txQuery.data.pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {selectedTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Monitored transaction details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-[#0f2942]">Monitored Transaction</h2>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                aria-label="Close modal"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Reference</dt>
                <dd className="font-mono text-xs">{selectedTx.reference}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Type</dt>
                <dd className="capitalize">{selectedTx.transactionType}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <TransactionStatusBadge status={selectedTx.status} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Amount (Simulated INR)</dt>
                <dd className="font-semibold text-[#0f2942]">{formatInrFromPaise(selectedTx.amountPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Refunded Total</dt>
                <dd>{formatInrFromPaise(selectedTx.refundedPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Reversed</dt>
                <dd>{selectedTx.isReversed ? "Yes" : "No"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Sender (Minimized)</dt>
                <dd>
                  {selectedTx.sender.name} ({selectedTx.sender.walletCode})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Receiver (Minimized)</dt>
                <dd>
                  {selectedTx.receiver.name} ({selectedTx.receiver.walletCode})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Description</dt>
                <dd>{selectedTx.description ?? "—"}</dd>
              </div>
              {selectedTx.failureReason && (
                <div className="flex justify-between text-rose-700">
                  <dt>Failure Reason</dt>
                  <dd>{selectedTx.failureReason}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-slate-500">Created At</dt>
                <dd>{new Date(selectedTx.createdAt).toLocaleString("en-IN")}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {refundTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm transaction refund"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <form
            onSubmit={handleConfirmRefund}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-[#0f2942]">Confirm Transaction Refund</h2>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                aria-label="Close refund dialog"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Refunding <span className="font-mono font-semibold">{refundTarget.reference}</span> appends balanced
              double-entry compensating postings (debits {refundTarget.receiver.walletCode}, credits{" "}
              {refundTarget.sender.walletCode}). Remaining refundable:{" "}
              <span className="font-semibold">
                {formatInrFromPaise((BigInt(refundTarget.amountPaise) - BigInt(refundTarget.refundedPaise)).toString())}
              </span>
              .
            </div>

            {dialogError && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{dialogError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="refund-amount-inr">Refund Amount (Simulated INR)</Label>
              <Input
                id="refund-amount-inr"
                inputMode="decimal"
                value={refundAmountInr}
                onChange={(e) => setRefundAmountInr(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="refund-reason">Reason (min 5 characters)</Label>
              <Input
                id="refund-reason"
                placeholder="e.g. Partial settlement return per finance audit"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRefundTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={refundMutation.isPending}>
                {refundMutation.isPending ? "Processing Refund..." : "Confirm Refund"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {reverseTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm transaction reversal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <form
            onSubmit={handleConfirmReversal}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-rose-800">Confirm Full Reversal</h2>
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                aria-label="Close reversal dialog"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
              You are about to fully reverse{" "}
              <span className="font-mono font-semibold">{reverseTarget.reference}</span> for{" "}
              <span className="font-semibold">{formatInrFromPaise(reverseTarget.amountPaise)}</span>. This appends
              immutable opposite ledger entries and cannot be undone or repeated.
            </div>

            {dialogError && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{dialogError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="reversal-reason">Reversal Reason (min 5 characters)</Label>
              <Input
                id="reversal-reason"
                placeholder="e.g. Erroneous duplicate operational transfer"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={reverseMutation.isPending}>
                {reverseMutation.isPending ? "Reversing..." : "Confirm Reversal"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
