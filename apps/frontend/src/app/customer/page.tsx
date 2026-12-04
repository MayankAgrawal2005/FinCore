"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, History, Users, Wallet } from "lucide-react";
import { TransactionStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

export interface WalletSummary {
  id: string;
  walletCode: string;
  currency: string;
  status: string;
  balancePaise: string;
  incomingTotalPaise: string;
  outgoingTotalPaise: string;
  completedTransactionsCount: number;
}

export interface TransactionItem {
  id: string;
  reference: string;
  transactionType: string;
  status: string;
  amountPaise: string;
  currency: string;
  description: string | null;
  failureReason: string | null;
  direction: "incoming" | "outgoing";
  counterpartyName: string;
  counterpartyWalletCode: string | null;
  createdAt: string;
}

export default function CustomerOverviewPage() {
  const { data: user } = useAuth();

  const walletQuery = useQuery({
    queryKey: ["wallet"],
    queryFn: () => apiRequest<{ wallet: WalletSummary }>("/api/v1/wallets/me").then((r) => r.wallet),
  });

  const recentTxQuery = useQuery({
    queryKey: ["transactions", "recent"],
    queryFn: () =>
      apiRequest<{ transactions: TransactionItem[] }>("/api/v1/transactions?limit=5&page=1").then(
        (r) => r.transactions
      ),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">
            Welcome back, {user?.fullName ?? "Customer"}
          </h1>
          <p className="text-sm text-slate-600">
            Simulated INR balance overview and recent wallet activity.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/customer/send"
            className="inline-flex items-center gap-2 rounded-lg bg-[#0f2942] px-4 py-2 text-sm font-medium text-white hover:bg-[#173b5e]"
          >
            <ArrowLeftRight className="h-4 w-4" />
            Send Money
          </Link>
          <Link
            href="/customer/beneficiaries"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <Users className="h-4 w-4" />
            Beneficiaries
          </Link>
          <Link
            href="/customer/transactions"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <History className="h-4 w-4" />
            History
          </Link>
        </div>
      </div>

      {walletQuery.isError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Failed to load wallet summary. Please refresh and try again.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Available Simulated Balance</span>
              <Wallet className="h-4 w-4 text-[#0f2942]" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#0f2942]">
              {walletQuery.isLoading
                ? "Loading..."
                : walletQuery.data
                  ? formatInrFromPaise(walletQuery.data.balancePaise)
                  : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              Wallet {walletQuery.data?.walletCode ?? "—"} • INR (Simulated)
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Total Incoming Funds</span>
              <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-emerald-700">
              {walletQuery.isLoading
                ? "Loading..."
                : walletQuery.data
                  ? formatInrFromPaise(walletQuery.data.incomingTotalPaise)
                  : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">Completed simulated credits</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Total Outgoing Funds</span>
              <ArrowUpRight className="h-4 w-4 text-slate-600" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-slate-900">
              {walletQuery.isLoading
                ? "Loading..."
                : walletQuery.data
                  ? formatInrFromPaise(walletQuery.data.outgoingTotalPaise)
                  : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">Completed simulated transfers sent</p>
          </CardContent>
        </Card>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recent Transactions</CardTitle>
            <CardDescription>Latest simulated transfers and funding activity</CardDescription>
          </div>
          <Link href="/customer/transactions" className="text-sm font-medium text-[#0f2942] hover:underline">
            View all
          </Link>
        </CardHeader>
        <CardContent>
          {recentTxQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-slate-500">Loading recent transactions...</p>
          ) : recentTxQuery.isError ? (
            <p role="alert" className="py-6 text-center text-sm text-rose-700">
              Unable to load recent transactions.
            </p>
          ) : !recentTxQuery.data || recentTxQuery.data.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              No transactions yet. Add a beneficiary and send your first simulated transfer.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Reference</th>
                    <th className="py-2.5 pr-4">Counterparty</th>
                    <th className="py-2.5 pr-4">Direction</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentTxQuery.data.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-700">{tx.reference}</td>
                      <td className="py-3 pr-4 text-slate-900">{tx.counterpartyName}</td>
                      <td className="py-3 pr-4 capitalize text-slate-600">{tx.direction}</td>
                      <td
                        className={`py-3 pr-4 font-medium ${
                          tx.status === "failed"
                            ? "text-rose-700"
                            : tx.direction === "incoming"
                              ? "text-emerald-700"
                              : "text-slate-900"
                        }`}
                      >
                        {tx.direction === "incoming" ? "+" : "-"}
                        {formatInrFromPaise(tx.amountPaise)}
                      </td>
                      <td className="py-3">
                        <TransactionStatusBadge status={tx.status} />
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
