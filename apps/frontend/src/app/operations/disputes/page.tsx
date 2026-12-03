"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, X } from "lucide-react";
import { DisputeStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

interface OpsDispute {
  id: string;
  disputeReference: string;
  transactionId: string;
  transactionReference: string;
  amountPaise: string;
  customerName: string;
  reason: string;
  status: string;
  resolutionNote: string | null;
  reviewedByName: string | null;
  createdAt: string;
}

export default function OperationsDisputesPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = React.useState("");
  const [activeDispute, setActiveDispute] = React.useState<OpsDispute | null>(null);
  const [nextStatus, setNextStatus] = React.useState<"in_review" | "resolved" | "rejected">("in_review");
  const [resolutionNote, setResolutionNote] = React.useState("");

  const disputesQuery = useQuery({
    queryKey: ["ops-disputes", statusFilter],
    queryFn: () => {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      return apiRequest<{ disputes: OpsDispute[] }>(`/api/v1/operations/disputes${qs}`).then(
        (r) => r.disputes
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { id: string; status: string; resolutionNote?: string }) =>
      apiRequest(`/api/v1/operations/disputes/${payload.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: payload.status,
          ...(payload.resolutionNote?.trim() ? { resolutionNote: payload.resolutionNote.trim() } : {}),
        }),
      }),
    onSuccess: () => {
      setActiveDispute(null);
      setResolutionNote("");
      void queryClient.invalidateQueries({ queryKey: ["ops-disputes"] });
      void queryClient.invalidateQueries({ queryKey: ["ops-overview"] });
    },
  });

  function openReviewModal(d: OpsDispute) {
    updateMutation.reset();
    setActiveDispute(d);
    setNextStatus(d.status === "open" ? "in_review" : "resolved");
    setResolutionNote(d.resolutionNote ?? "");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Dispute Management</h1>
          <p className="text-sm text-slate-600">
            Review customer disputes and record audit status transitions.
          </p>
        </div>

        <select
          aria-label="Filter disputes by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
        >
          <option value="">All Statuses</option>
          <option value="open">Open</option>
          <option value="in_review">In Review</option>
          <option value="resolved">Resolved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-600">
        <strong>Accounting Guardrail:</strong> Updating or resolving a dispute records an audit decision
        only and does not automatically issue a refund or modify wallet balances.
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Disputes Queue</CardTitle>
          <CardDescription>Open, in-review, resolved, and rejected customer disputes</CardDescription>
        </CardHeader>
        <CardContent>
          {disputesQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading disputes...</p>
          ) : disputesQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              Unable to load disputes.
            </p>
          ) : !disputesQuery.data || disputesQuery.data.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No disputes matched this filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Dispute Ref</th>
                    <th className="py-2.5 pr-4">Customer</th>
                    <th className="py-2.5 pr-4">Transaction</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {disputesQuery.data.map((d) => {
                    const isTerminal = d.status === "resolved" || d.status === "rejected";
                    return (
                      <tr key={d.id}>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">{d.disputeReference}</td>
                        <td className="py-3 pr-4 text-slate-900">{d.customerName}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                          {d.transactionReference}
                        </td>
                        <td className="py-3 pr-4 font-medium text-slate-900">
                          {formatInrFromPaise(d.amountPaise)}
                        </td>
                        <td className="py-3 pr-4">
                          <DisputeStatusBadge status={d.status} />
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openReviewModal(d)}
                          >
                            {isTerminal ? "View" : "Review"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {activeDispute && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Review dispute"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-[#0f2942]">
                Dispute {activeDispute.disputeReference}
              </h2>
              <button
                type="button"
                onClick={() => setActiveDispute(null)}
                aria-label="Close modal"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                <p>
                  <strong>Customer:</strong> {activeDispute.customerName} •{" "}
                  <strong>TXN:</strong> {activeDispute.transactionReference} (
                  {formatInrFromPaise(activeDispute.amountPaise)})
                </p>
                <p className="mt-1.5">
                  <strong>Reason:</strong> {activeDispute.reason}
                </p>
              </div>

              {updateMutation.isError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {updateMutation.error instanceof ApiError
                      ? updateMutation.error.message
                      : "Could not update dispute"}
                  </span>
                </div>
              )}

              {activeDispute.status === "resolved" || activeDispute.status === "rejected" ? (
                <div className="space-y-2">
                  <p>
                    <strong>Final Status:</strong> <DisputeStatusBadge status={activeDispute.status} />
                  </p>
                  <p>
                    <strong>Resolution Note:</strong> {activeDispute.resolutionNote ?? "—"}
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    updateMutation.mutate({
                      id: activeDispute.id,
                      status: nextStatus,
                      resolutionNote,
                    });
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="nextStatus">New Dispute Status</Label>
                    <select
                      id="nextStatus"
                      value={nextStatus}
                      onChange={(e) =>
                        setNextStatus(e.target.value as "in_review" | "resolved" | "rejected")
                      }
                      className="flex h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                    >
                      {activeDispute.status === "open" && <option value="in_review">In Review</option>}
                      <option value="resolved">Resolved</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="resolutionNote">Resolution Note</Label>
                    <textarea
                      id="resolutionNote"
                      rows={3}
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="Document review findings or resolution basis..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setActiveDispute(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={updateMutation.isPending}>
                      {updateMutation.isPending ? "Saving..." : "Update Dispute"}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
