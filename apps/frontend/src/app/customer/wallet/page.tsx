"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import type { WalletSummary } from "@/app/customer/page";

export default function CustomerWalletPage() {
  const walletQuery = useQuery({
    queryKey: ["wallet"],
    queryFn: () => apiRequest<{ wallet: WalletSummary }>("/api/v1/wallets/me").then((r) => r.wallet),
  });

  if (walletQuery.isLoading) {
    return <p className="py-8 text-sm text-slate-500">Loading wallet details...</p>;
  }

  if (walletQuery.isError || !walletQuery.data) {
    return (
      <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        Unable to load wallet details.
      </div>
    );
  }

  const w = walletQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Simulated Wallet</h1>
        <p className="text-sm text-slate-600">
          Authoritative simulated INR wallet backed by double-entry ledger entries.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg text-[#0f2942]">
              <Wallet className="h-5 w-5" />
              Wallet {w.walletCode}
            </CardTitle>
            <CardDescription>Share this wallet code with other FinCore customers to receive simulated transfers.</CardDescription>
          </div>
          <Badge variant={w.status === "active" ? "success" : "destructive"} className="uppercase">
            {w.status}
          </Badge>
        </CardHeader>
        <CardContent className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs uppercase text-slate-500">Current Balance (Simulated)</p>
            <p className="mt-1 text-2xl font-bold text-[#0f2942]">{formatInrFromPaise(w.balancePaise)}</p>
          </div>
          <div>
            <p className="text-xs uppercase text-slate-500">Currency</p>
            <p className="mt-1 text-lg font-semibold text-slate-900">{w.currency} (Simulated)</p>
          </div>
          <div>
            <p className="text-xs uppercase text-slate-500">Total Incoming</p>
            <p className="mt-1 text-lg font-semibold text-emerald-700">
              {formatInrFromPaise(w.incomingTotalPaise)}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase text-slate-500">Total Outgoing</p>
            <p className="mt-1 text-lg font-semibold text-slate-900">
              {formatInrFromPaise(w.outgoingTotalPaise)}
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        <p className="font-medium text-slate-900">Simulated Funding Policy</p>
        <p className="mt-1">
          Opening balances are seeded against a balanced simulated funding account. To add simulated INR funds
          using Razorpay Test Mode, visit{" "}
          <Link href="/customer/payment-intents" className="font-medium text-[#0f2942] underline">
            Top-Up Intents (Add Money)
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
