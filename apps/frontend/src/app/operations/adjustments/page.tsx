"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Undo2 } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface RefundRecord {
  id: string;
  refundReference: string;
  originalTransactionId: string;
  originalTransactionReference: string;
  refundTransactionId: string | null;
  refundTransactionReference: string | null;
  amountPaise: string;
  currency: string;
  reason: string;
  status: string;
  createdAt: string;
}

interface ReversalRecord {
  id: string;
  reversalReference: string;
  originalTransactionId: string;
  originalTransactionReference: string;
  reversalTransactionId: string | null;
  reversalTransactionReference: string | null;
  amountPaise: string;
  currency: string;
  reason: string;
  status: string;
  createdAt: string;
}

export default function OperationsAdjustmentsPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);

  const refundsQuery = useQuery({
    queryKey: ["ops-refunds"],
    enabled: Boolean(user && perms.canRefundOrReverse),
    queryFn: () =>
      apiRequest<{ refunds: RefundRecord[] }>("/api/v1/refunds?page=1&limit=20").then((r) => r.refunds),
  });

  const reversalsQuery = useQuery({
    queryKey: ["ops-reversals"],
    enabled: Boolean(user && perms.canRefundOrReverse),
    queryFn: () =>
      apiRequest<{ reversals: ReversalRecord[] }>("/api/v1/reversals?page=1&limit=20").then(
        (r) => r.reversals
      ),
  });

  if (user && !perms.canRefundOrReverse) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Refund and Reversal controls are strictly limited to Finance Administrators."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Refunds &amp; Reversals</h1>
          <p className="text-sm text-slate-600">
            Compensating double-entry ledger records. Trigger new adjustments from Transaction Monitoring.
          </p>
        </div>
        <Link
          href="/operations/transactions"
          className="rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
        >
          Open Transactions &amp; Ledger
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <RotateCcw className="h-4 w-4 text-[#0f2942]" /> Compensating Refunds
            </CardTitle>
            <CardDescription>Partial or full refunds posted as immutable ledger entries.</CardDescription>
          </CardHeader>
          <CardContent>
            {refundsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading refunds...</p>
            ) : refundsQuery.isError ? (
              <p role="alert" className="text-sm text-rose-600">
                Unable to load refunds.
              </p>
            ) : (refundsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No refunds posted yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {refundsQuery.data?.map((r) => (
                  <div key={r.id} className="space-y-1 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0f2942]">
                        {r.refundReference}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {formatInrFromPaise(r.amountPaise)}
                        </span>
                        <Badge variant="outline">{r.status}</Badge>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">
                      Original: {r.originalTransactionReference}
                      {r.refundTransactionReference ? ` • Offset: ${r.refundTransactionReference}` : ""}
                    </p>
                    <p className="text-xs text-slate-600">{r.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Undo2 className="h-4 w-4 text-rose-700" /> Compensating Reversals
            </CardTitle>
            <CardDescription>Full transfer reversals linked to original ledger entries.</CardDescription>
          </CardHeader>
          <CardContent>
            {reversalsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading reversals...</p>
            ) : reversalsQuery.isError ? (
              <p role="alert" className="text-sm text-rose-600">
                Unable to load reversals.
              </p>
            ) : (reversalsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No reversals posted yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {reversalsQuery.data?.map((rev) => (
                  <div key={rev.id} className="space-y-1 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-rose-700">
                        {rev.reversalReference}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {formatInrFromPaise(rev.amountPaise)}
                        </span>
                        <Badge variant="outline">{rev.status}</Badge>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">
                      Original: {rev.originalTransactionReference}
                      {rev.reversalTransactionReference
                        ? ` • Offset: ${rev.reversalTransactionReference}`
                        : ""}
                    </p>
                    <p className="text-xs text-slate-600">{rev.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
