"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  History,
  Lock,
  Users,
  Wallet,
} from "lucide-react";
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
  heldBalancePaise?: string;
  availableBalancePaise?: string;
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
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const recentTxQuery = useQuery({
    queryKey: ["transactions", "recent"],
    queryFn: () =>
      apiRequest<{ transactions: TransactionItem[] }>("/api/v1/transactions?limit=5&page=1").then(
        (r) => r.transactions
      ),
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const wallet = walletQuery.data;
  const totalBig = wallet ? BigInt(wallet.balancePaise) : 0n;
  const heldBig = wallet ? BigInt(wallet.heldBalancePaise ?? "0") : 0n;
  const availableBig = wallet
    ? BigInt(wallet.availableBalancePaise ?? (totalBig - heldBig).toString())
    : 0n;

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

      {wallet && heldBig > 0n && (
        <div
          role="note"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{formatInrFromPaise(heldBig)}</strong> is temporarily on hold and unavailable for
              transfers. Your spendable balance is{" "}
              <strong>{formatInrFromPaise(availableBig)}</strong>.
            </span>
          </div>
          <Link href="/customer/wallet" className="font-semibold text-amber-900 underline">
            View Funds on Hold
          </Link>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Available Balance</span>
              <Wallet className="h-4 w-4 text-[#0f2942]" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#0f2942]">
              {walletQuery.isLoading ? "Loading..." : wallet ? formatInrFromPaise(availableBig) : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              Spendable balance • Wallet {wallet?.walletCode ?? "—"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Total Wallet Balance</span>
              <Wallet className="h-4 w-4 text-slate-500" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-slate-900">
              {walletQuery.isLoading ? "Loading..." : wallet ? formatInrFromPaise(totalBig) : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">Includes active reserved holds</p>
          </CardContent>
        </Card>

        <Card className={heldBig > 0n ? "border-amber-200 bg-amber-50/40" : "border-slate-200"}>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Held / Reserved Balance</span>
              <Lock className={`h-4 w-4 ${heldBig > 0n ? "text-amber-700" : "text-slate-400"}`} />
            </CardDescription>
            <CardTitle
              className={`text-2xl font-bold ${heldBig > 0n ? "text-amber-800" : "text-slate-900"}`}
            >
              {walletQuery.isLoading ? "Loading..." : wallet ? formatInrFromPaise(heldBig) : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              Held funds are temporarily unavailable for transfers
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Total Incoming Funds</span>
              <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
            </CardDescription>
            <CardTitle className="text-xl font-bold text-emerald-700">
              {walletQuery.isLoading
                ? "Loading..."
                : wallet
                  ? formatInrFromPaise(wallet.incomingTotalPaise)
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
            <CardTitle className="text-xl font-bold text-slate-900">
              {walletQuery.isLoading
                ? "Loading..."
                : wallet
                  ? formatInrFromPaise(wallet.outgoingTotalPaise)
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
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Counterparty</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentTxQuery.data.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">{tx.reference}</td>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium text-slate-900">{tx.counterpartyName}</p>
                        <p className="text-xs text-slate-500">{tx.counterpartyWalletCode ?? "Funding"}</p>
                      </td>
                      <td className="py-2.5 pr-4">
                        <TransactionStatusBadge status={tx.status} />
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          tx.direction === "incoming" ? "text-emerald-700" : "text-slate-900"
                        }`}
                      >
                        {tx.direction === "incoming" ? "+" : "-"}
                        {formatInrFromPaise(tx.amountPaise)}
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
