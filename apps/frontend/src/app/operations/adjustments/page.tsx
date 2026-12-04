"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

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
  const isFinanceAdmin = user?.role === "finance_admin";

  const refundsQuery = useQuery({
    queryKey: ["ops-refunds"],
    queryFn: () =>
      apiRequest<{ refunds: RefundRecord[] }>("/api/v1/refunds?page=1&limit=20").then((r) => r.refunds),
  });

  const reversalsQuery = useQuery({
    queryKey: ["ops-reversals"],
    queryFn: () =>
      apiRequest<{ reversals: ReversalRecord[] }>("/api/v1/reversals?page=1&limit=20").then(
        (r) => r.reversals
      ),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Refunds &amp; Reversals History</h1>
          <p className="text-sm text-slate-600">
            Audit history of balanced double-entry refund and reversal postings.
            {isFinanceAdmin
              ? " Initiate new refunds or reversals from Transaction Monitoring."
              : " Read-only view; only finance_admin may initiate refunds or reversals."}
          </p>
        </div>

        <Link
          href="/operations/transactions"
          className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          Go to Transaction Monitoring
        </Link>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <Undo2 className="h-4 w-4" />
            Recent Refunds
          </CardTitle>
          <CardDescription>Full and partial compensating refund entries</CardDescription>
        </CardHeader>
        <CardContent>
          {refundsQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-slate-500">Loading refunds...</p>
          ) : refundsQuery.isError ? (
            <p role="alert" className="py-6 text-center text-sm text-rose-700">
              Unable to load refunds.
            </p>
          ) : !refundsQuery.data || refundsQuery.data.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No refunds recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Refund Ref</th>
                    <th className="py-2.5 pr-4">Original Tx</th>
                    <th className="py-2.5 pr-4">Ledger Tx</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Reason</th>
                    <th className="py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {refundsQuery.data.map((ref) => (
                    <tr key={ref.id}>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-800">{ref.refundReference}</td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                        {ref.originalTransactionReference}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                        {ref.refundTransactionReference ?? "—"}
                      </td>
                      <td className="py-3 pr-4 font-semibold text-[#0f2942]">
                        {formatInrFromPaise(ref.amountPaise)}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={ref.status === "completed" ? "success" : "secondary"} className="capitalize">
                          {ref.status}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">{ref.reason}</td>
                      <td className="py-3 text-xs text-slate-500">
                        {new Date(ref.createdAt).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <RotateCcw className="h-4 w-4" />
            Recent Reversals
          </CardTitle>
          <CardDescription>Full transaction reversals linked to original transactions</CardDescription>
        </CardHeader>
        <CardContent>
          {reversalsQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-slate-500">Loading reversals...</p>
          ) : reversalsQuery.isError ? (
            <p role="alert" className="py-6 text-center text-sm text-rose-700">
              Unable to load reversals.
            </p>
          ) : !reversalsQuery.data || reversalsQuery.data.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No reversals recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Reversal Ref</th>
                    <th className="py-2.5 pr-4">Original Tx</th>
                    <th className="py-2.5 pr-4">Ledger Tx</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Reason</th>
                    <th className="py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reversalsQuery.data.map((rev) => (
                    <tr key={rev.id}>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-800">{rev.reversalReference}</td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                        {rev.originalTransactionReference}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                        {rev.reversalTransactionReference ?? "—"}
                      </td>
                      <td className="py-3 pr-4 font-semibold text-[#0f2942]">
                        {formatInrFromPaise(rev.amountPaise)}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={rev.status === "completed" ? "success" : "secondary"} className="capitalize">
                          {rev.status}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">{rev.reason}</td>
                      <td className="py-3 text-xs text-slate-500">
                        {new Date(rev.createdAt).toLocaleString("en-IN")}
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
