"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { TransactionStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

interface OperationsOverview {
  totalCustomers: number;
  totalWallets: number;
  totalTransactions: number;
  completedTransactions: number;
  failedTransactions: number;
  totalVolumePaise: string;
  openDisputes: number;
  recentActivity: Array<{
    id: string;
    reference: string;
    transactionType: string;
    status: string;
    amountPaise: string;
    sourceWalletCode: string | null;
    destinationWalletCode: string;
    createdAt: string;
  }>;
}

export default function OperationsOverviewPage() {
  const overviewQuery = useQuery({
    queryKey: ["ops-overview"],
    queryFn: () =>
      apiRequest<{ overview: OperationsOverview }>("/api/v1/operations/overview").then(
        (r) => r.overview
      ),
  });

  if (overviewQuery.isLoading) {
    return <p className="py-8 text-sm text-slate-500">Loading operations metrics...</p>;
  }

  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        Unable to load operations overview metrics.
      </div>
    );
  }

  const data = overviewQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Operations Overview</h1>
        <p className="text-sm text-slate-600">
          Live database aggregates across simulated customers, wallets, transactions, and disputes.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription>Total Simulated Volume (Completed)</CardDescription>
            <CardTitle className="text-2xl font-bold text-[#0f2942]">
              {formatInrFromPaise(data.totalVolumePaise)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">Sum of settled funding and transfer records</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription>Customers &amp; Wallets</CardDescription>
            <CardTitle className="text-2xl font-bold text-slate-900">
              {data.totalCustomers} / {data.totalWallets}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">Registered customers / active simulated wallets</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription>Transactions (Completed / Failed)</CardDescription>
            <CardTitle className="text-2xl font-bold text-slate-900">
              {data.totalTransactions}{" "}
              <span className="text-sm font-medium text-emerald-700">({data.completedTransactions} ok</span>{" "}
              <span className="text-sm font-medium text-rose-700">/ {data.failedTransactions} failed)</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">All recorded platform transactions</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200 sm:col-span-2 lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardDescription>Open &amp; In-Review Disputes</CardDescription>
              <CardTitle className="text-xl font-bold text-amber-800">{data.openDisputes}</CardTitle>
            </div>
            <Link href="/operations/disputes" className="text-sm font-medium text-[#0f2942] hover:underline">
              Review Disputes Queue
            </Link>
          </CardHeader>
        </Card>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recent Financial Activity</CardTitle>
            <CardDescription>Latest platform transactions across simulated wallets</CardDescription>
          </div>
          <Link href="/operations/transactions" className="text-sm font-medium text-[#0f2942] hover:underline">
            Monitor All
          </Link>
        </CardHeader>
        <CardContent>
          {data.recentActivity.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No financial activity recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Reference</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4">Source</th>
                    <th className="py-2.5 pr-4">Destination</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentActivity.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-700">{item.reference}</td>
                      <td className="py-3 pr-4 capitalize text-slate-700">{item.transactionType}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {item.sourceWalletCode ?? "SYSTEM_SIMULATED_FUNDING"}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{item.destinationWalletCode}</td>
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {formatInrFromPaise(item.amountPaise)}
                      </td>
                      <td className="py-3">
                        <TransactionStatusBadge status={item.status} />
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
