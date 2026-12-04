"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, History, Info, X } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { DisputeStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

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

interface DisputeActivityRow {
  id: string;
  action: string;
  entityId: string | null;
  actorName: string;
  metadata: {
    disputeReference?: string;
    previousStatus?: string;
    nextStatus?: string;
    resolutionNote?: string | null;
  };
  createdAt: string;
}

export default function OperationsDisputesPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = React.useState("");
  const [activeDispute, setActiveDispute] = React.useState<OpsDispute | null>(null);
  const [nextStatus, setNextStatus] = React.useState<"in_review" | "resolved" | "rejected">("in_review");
  const [resolutionNote, setResolutionNote] = React.useState("");

  const disputesQuery = useQuery({
    queryKey: ["ops-disputes", statusFilter],
    enabled: Boolean(user && perms.canViewDisputes),
    queryFn: () => {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      return apiRequest<{ disputes: OpsDispute[] }>(`/api/v1/operations/disputes${qs}`).then(
        (r) => r.disputes
      );
    },
  });

  const activityQuery = useQuery({
    queryKey: ["ops-dispute-activity"],
    enabled: Boolean(user && perms.canViewDisputes),
    queryFn: () =>
      apiRequest<{ activity: DisputeActivityRow[] }>("/api/v1/operations/dispute-activity?limit=15").then(
        (r) => r.activity
      ),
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
      void queryClient.invalidateQueries({ queryKey: ["ops-dispute-activity"] });
      void queryClient.invalidateQueries({ queryKey: ["ops-overview"] });
    },
  });

  if (user && !perms.canViewDisputes) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Customer dispute queues are outside the Platform Administrator boundary."
      />
    );
  }

  function startReview(d: OpsDispute, targetStatus: "in_review" | "resolved" | "rejected") {
    setActiveDispute(d);
    setNextStatus(targetStatus);
    setResolutionNote(d.resolutionNote ?? "");
    updateMutation.reset();
  }

  function submitUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDispute) return;
    updateMutation.mutate({
      id: activeDispute.id,
      status: nextStatus,
      resolutionNote,
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {perms.canResolveDisputes ? "Support Dispute Queue" : "Dispute Review (Read-Only)"}
          </h2>
          <p className="text-sm text-slate-600">
            {perms.canResolveDisputes
              ? "Review customer-raised disputes and transition cases from open -> in review -> resolved or rejected."
              : "Monitor customer dispute cases and agent resolution history. Status updates require Support Agent authorization."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="dispute-filter" className="text-xs text-slate-600">
            Status
          </Label>
          <select
            id="dispute-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="in_review">In Review</option>
            <option value="resolved">Resolved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {!perms.canResolveDisputes ? (
        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Read-only access for {roleConfig.displayName}: only Support Agents can claim, resolve, or reject customer disputes.
          </span>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Dispute Queue</CardTitle>
          <CardDescription>Valid lifecycle: open -&gt; in_review -&gt; resolved / rejected.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {disputesQuery.isLoading ? (
            <p className="text-sm text-slate-600">Loading disputes...</p>
          ) : disputesQuery.isError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              {disputesQuery.error instanceof Error ? disputesQuery.error.message : "Failed to load disputes."}
            </div>
          ) : (disputesQuery.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No disputes match the current filter.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {disputesQuery.data?.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{d.disputeReference}</span>
                      <DisputeStatusBadge status={d.status} />
                      <span className="text-xs text-slate-500">
                        Tx {d.transactionReference} • {formatInrFromPaise(d.amountPaise)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">Raised by: {d.customerName}</p>
                    <p className="text-sm text-slate-700">{d.reason}</p>
                    {d.resolutionNote ? (
                      <p className="text-xs text-emerald-700">
                        Resolution note: {d.resolutionNote}
                        {d.reviewedByName ? ` (by ${d.reviewedByName})` : ""}
                      </p>
                    ) : null}
                  </div>

                  {perms.canResolveDisputes ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {d.status === "open" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => startReview(d, "in_review")}
                        >
                          Mark In Review
                        </Button>
                      ) : null}
                      {d.status === "open" || d.status === "in_review" ? (
                        <>
                          <Button size="sm" onClick={() => startReview(d, "resolved")}>
                            Resolve
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => startReview(d, "rejected")}
                          >
                            Reject
                          </Button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-[#0f2942]" /> Dispute Activity Log
          </CardTitle>
          <CardDescription>Immutable audit events for dispute lifecycle transitions.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-slate-100 text-xs">
          {activityQuery.isLoading ? (
            <p className="text-slate-500">Loading dispute history...</p>
          ) : (activityQuery.data ?? []).length === 0 ? (
            <p className="text-slate-500">No dispute status updates logged yet.</p>
          ) : (
            activityQuery.data?.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="font-medium text-slate-900">
                    {entry.metadata.disputeReference ?? entry.entityId ?? "Dispute"} •{" "}
                    {entry.metadata.previousStatus ?? "-"} -&gt; {entry.metadata.nextStatus ?? entry.action}
                  </p>
                  <p className="text-slate-500">
                    Actor: {entry.actorName}
                    {entry.metadata.resolutionNote ? ` • "${entry.metadata.resolutionNote}"` : ""}
                  </p>
                </div>
                <span className="text-slate-500">
                  {new Date(entry.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {activeDispute && perms.canResolveDisputes ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dispute-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <Card className="w-full max-w-md bg-white">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle id="dispute-modal-title">
                  Update Dispute {activeDispute.disputeReference}
                </CardTitle>
                <CardDescription>
                  Transition to: <strong className="uppercase">{nextStatus.replace("_", " ")}</strong>
                </CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setActiveDispute(null)}>
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitUpdate} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="dispute-note">Resolution / Review Note</Label>
                  <textarea
                    id="dispute-note"
                    rows={3}
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Document support findings or decision..."
                    className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f2942]"
                  />
                </div>

                {updateMutation.isError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {updateMutation.error instanceof ApiError
                        ? updateMutation.error.message
                        : "Unable to update dispute."}
                    </span>
                  </div>
                ) : null}

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setActiveDispute(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={updateMutation.isPending}>
                    {updateMutation.isPending ? "Saving..." : "Confirm Update"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
