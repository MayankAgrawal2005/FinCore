"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Info, Lock, RefreshCw, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import type { WalletSummary } from "@/app/customer/page";

interface CustomerHoldItem {
  id: string;
  holdReference: string;
  amountPaise: string;
  currency: string;
  status: "active" | "released" | "captured" | "expired";
  reason: string | null;
  expiresAt: string | null;
  capturedAt: string | null;
  releasedAt: string | null;
  expiredAt: string | null;
  createdAt: string;
}

function holdStatusVariant(status: CustomerHoldItem["status"]): "warning" | "success" | "outline" {
  if (status === "active") return "warning";
  if (status === "captured") return "success";
  return "outline";
}

function holdStatusLabel(status: CustomerHoldItem["status"]): string {
  switch (status) {
    case "active":
      return "Active";
    case "released":
      return "Released";
    case "captured":
      return "Captured";
    case "expired":
      return "Expired";
  }
}

export default function CustomerWalletPage() {
  const walletQuery = useQuery({
    queryKey: ["wallet"],
    queryFn: () => apiRequest<{ wallet: WalletSummary }>("/api/v1/wallets/me").then((r) => r.wallet),
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const holdsQuery = useQuery({
    queryKey: ["customer-holds"],
    queryFn: () =>
      apiRequest<{ holds: CustomerHoldItem[] }>("/api/v1/holds?limit=25").then((r) => r.holds),
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  if (walletQuery.isLoading) {
    return <p className="py-8 text-sm text-slate-500">Loading wallet details...</p>;
  }

  if (walletQuery.isError || !walletQuery.data) {
    return (
      <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        Unable to load wallet details. Please refresh and try again.
      </div>
    );
  }

  const w = walletQuery.data;
  const totalBig = BigInt(w.balancePaise);
  const heldBig = BigInt(w.heldBalancePaise ?? "0");
  const availableBig = BigInt(w.availableBalancePaise ?? (totalBig - heldBig).toString());

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Simulated Wallet</h1>
          <p className="text-sm text-slate-600">
            Authoritative simulated INR wallet balances and reserved funds summary.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void walletQuery.refetch();
            void holdsQuery.refetch();
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Balances
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg text-[#0f2942]">
              <Wallet className="h-5 w-5" />
              Wallet {w.walletCode}
            </CardTitle>
            <CardDescription>
              Share this wallet code with other FinCore customers to receive simulated transfers.
            </CardDescription>
          </div>
          <Badge variant={w.status === "active" ? "success" : "destructive"} className="uppercase">
            {w.status}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Available Balance</p>
              <p className="mt-1 text-2xl font-bold text-[#0f2942]">
                {formatInrFromPaise(availableBig)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Ready for immediate transfer</p>
            </div>

            <div className="rounded-lg border border-slate-200 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Total Wallet Balance</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {formatInrFromPaise(totalBig)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Total posted balance ({w.currency})</p>
            </div>

            <div
              className={`rounded-lg border p-4 ${
                heldBig > 0n ? "border-amber-300 bg-amber-50" : "border-slate-200"
              }`}
            >
              <p className="flex items-center gap-1.5 text-xs font-medium uppercase text-amber-900">
                <Lock className="h-3.5 w-3.5" /> Held / Reserved Balance
              </p>
              <p
                className={`mt-1 text-2xl font-bold ${
                  heldBig > 0n ? "text-amber-800" : "text-slate-900"
                }`}
              >
                {formatInrFromPaise(heldBig)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Held funds are temporarily unavailable
              </p>
            </div>
          </div>

          <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div>
              <p className="text-xs uppercase text-slate-500">Currency</p>
              <p className="mt-1 text-base font-semibold text-slate-900">{w.currency} (Simulated)</p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-500">Total Incoming</p>
              <p className="mt-1 text-base font-semibold text-emerald-700">
                {formatInrFromPaise(w.incomingTotalPaise)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-500">Total Outgoing</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {formatInrFromPaise(w.outgoingTotalPaise)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <Lock className="h-4 w-4 text-amber-700" />
            Funds on Hold
          </CardTitle>
          <CardDescription>
            Read-only record of active and historical balance reservations on your wallet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Funds on hold are temporarily unavailable for transfers. Contact support if you have questions.
            </span>
          </div>

          {holdsQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading hold records...</p>
          ) : holdsQuery.isError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              Unable to load funds-on-hold history right now.
            </div>
          ) : (holdsQuery.data ?? []).length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">
              You have no active or historical holds on this wallet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {holdsQuery.data?.map((hold) => (
                <div
                  key={hold.id}
                  className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0f2942]">
                        {hold.holdReference}
                      </span>
                      <Badge variant={holdStatusVariant(hold.status)}>
                        {holdStatusLabel(hold.status)}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-700">
                      {hold.reason || "Administrative funds reservation"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Created: {new Date(hold.createdAt).toLocaleString()}
                      {hold.expiresAt ? ` • Expires: ${new Date(hold.expiresAt).toLocaleString()}` : ""}
                      {hold.releasedAt ? ` • Released: ${new Date(hold.releasedAt).toLocaleString()}` : ""}
                      {hold.capturedAt ? ` • Captured: ${new Date(hold.capturedAt).toLocaleString()}` : ""}
                      {hold.expiredAt ? ` • Expired: ${new Date(hold.expiredAt).toLocaleString()}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-slate-900">
                      {formatInrFromPaise(hold.amountPaise)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        <p className="font-medium text-slate-900">Simulated Funding Policy</p>
        <p className="mt-1">
          Opening balances are provisioned against a balanced simulated funding account. To add simulated INR funds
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
