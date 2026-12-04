"use client";

import * as React from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, Send } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise, parseRupeesToPaise } from "@/lib/money";
import type { BeneficiaryItem } from "@/app/customer/beneficiaries/page";
import type { WalletSummary } from "@/app/customer/page";

const sendSchema = z.object({
  beneficiaryId: z.string().uuid("Select a beneficiary"),
  amountInr: z
    .string()
    .trim()
    .refine((val) => parseRupeesToPaise(val) !== null, {
      message: "Enter a valid positive INR amount (up to 2 decimals, e.g. 250.00)",
    }),
  description: z.string().trim().max(240, "Description must be 240 characters or fewer").optional(),
});

type SendFormValues = z.infer<typeof sendSchema>;

interface TransferResponse {
  simulatedPlatform: boolean;
  idempotentReplay: boolean;
  transaction: {
    id: string;
    reference: string;
    status: string;
    amountPaise: string;
    currency: string;
    description: string | null;
    sourceWalletCode: string;
    destinationWalletCode: string;
    createdAt: string;
  };
}

interface PendingReview {
  beneficiary: BeneficiaryItem;
  amountPaise: string;
  description: string;
  idempotencyKey: string;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `xfer-${crypto.randomUUID()}`;
  }
  return `xfer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function SendMoneyPage() {
  const queryClient = useQueryClient();
  const [review, setReview] = React.useState<PendingReview | null>(null);
  const [completedTx, setCompletedTx] = React.useState<TransferResponse["transaction"] | null>(null);

  const walletQuery = useQuery({
    queryKey: ["wallet"],
    queryFn: () => apiRequest<{ wallet: WalletSummary }>("/api/v1/wallets/me").then((r) => r.wallet),
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const beneficiariesQuery = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () =>
      apiRequest<{ beneficiaries: BeneficiaryItem[] }>("/api/v1/beneficiaries").then(
        (r) => r.beneficiaries
      ),
  });

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<SendFormValues>({
    resolver: zodResolver(sendSchema),
    defaultValues: {
      beneficiaryId: "",
      amountInr: "",
      description: "",
    },
  });

  const wallet = walletQuery.data;
  const totalBig = wallet ? BigInt(wallet.balancePaise) : 0n;
  const heldBig = wallet ? BigInt(wallet.heldBalancePaise ?? "0") : 0n;
  const availableBig = wallet
    ? BigInt(wallet.availableBalancePaise ?? (totalBig - heldBig).toString())
    : 0n;

  const watchedAmount = watch("amountInr");
  const requestedPaiseStr = parseRupeesToPaise(watchedAmount || "");
  const requestedBig = requestedPaiseStr ? BigInt(requestedPaiseStr) : 0n;
  const exceedsAvailable = Boolean(wallet && requestedPaiseStr && requestedBig > availableBig);

  const insufficientBalanceHint = React.useMemo(() => {
    if (!wallet || !exceedsAvailable) return null;
    if (heldBig > 0n) {
      return `Your total balance is ${formatInrFromPaise(totalBig)}, but ${formatInrFromPaise(heldBig)} is temporarily on hold. Your available balance is ${formatInrFromPaise(availableBig)}.`;
    }
    return `Requested transfer exceeds your available balance of ${formatInrFromPaise(availableBig)}.`;
  }, [wallet, exceedsAvailable, heldBig, totalBig, availableBig]);

  const transferMutation = useMutation({
    mutationFn: (payload: PendingReview) =>
      apiRequest<TransferResponse>("/api/v1/transfers", {
        method: "POST",
        body: JSON.stringify({
          beneficiaryId: payload.beneficiary.id,
          amountPaise: payload.amountPaise,
          description: payload.description || undefined,
          idempotencyKey: payload.idempotencyKey,
        }),
      }),
    onSuccess: (data) => {
      setCompletedTx(data.transaction);
      setReview(null);
      reset();
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["customer-holds"] });
    },
    onError: () => {
      // Refresh authoritative balances immediately in case a concurrent hold or transfer changed available funds
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["customer-holds"] });
    },
  });

  function onPrepareReview(values: SendFormValues) {
    const amountPaise = parseRupeesToPaise(values.amountInr);
    const beneficiary = beneficiariesQuery.data?.find((b) => b.id === values.beneficiaryId);
    if (!amountPaise || !beneficiary) {
      return;
    }
    if (wallet && BigInt(amountPaise) > availableBig) {
      return;
    }
    transferMutation.reset();
    setCompletedTx(null);
    setReview({
      beneficiary,
      amountPaise,
      description: values.description?.trim() ?? "",
      idempotencyKey: generateIdempotencyKey(),
    });
  }

  const reviewExceedsCurrentAvailable = Boolean(
    review && wallet && BigInt(review.amountPaise) > availableBig
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Send Simulated Money</h1>
        <p className="text-sm text-slate-600">
          Transfer simulated INR funds atomically to a saved FinCore beneficiary.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="border-slate-200 lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base text-[#0f2942]">
              {completedTx ? "Transfer Result" : review ? "Review & Confirm Transfer" : "Transfer Details"}
            </CardTitle>
            <CardDescription>
              {completedTx
                ? "Your simulated transfer has been recorded in the ledger."
                : review
                  ? "Verify recipient and simulated INR amount before submitting."
                  : "Select a saved beneficiary and enter the simulated INR amount."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {completedTx && (
              <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" />
                  <div>
                    <p className="font-semibold">Simulated Transfer Completed</p>
                    <p className="mt-1 text-sm">
                      Sent <strong>{formatInrFromPaise(completedTx.amountPaise)}</strong> to wallet{" "}
                      <code>{completedTx.destinationWalletCode}</code>.
                    </p>
                    <p className="mt-2 text-xs text-emerald-800">
                      Transaction Reference:{" "}
                      <code className="rounded bg-white px-1.5 py-0.5 font-semibold">
                        {completedTx.reference}
                      </code>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => setCompletedTx(null)}>
                    Send Another Transfer
                  </Button>
                  <Link
                    href="/customer/transactions"
                    className="inline-flex items-center rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-900 hover:bg-emerald-100"
                  >
                    View Transaction History
                  </Link>
                </div>
              </div>
            )}

            {!completedTx && review && (
              <div className="space-y-4">
                {(transferMutation.isError || reviewExceedsCurrentAvailable) && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-1">
                      <p>
                        {transferMutation.error instanceof ApiError
                          ? transferMutation.error.message
                          : reviewExceedsCurrentAvailable && heldBig > 0n
                            ? `Your total balance is ${formatInrFromPaise(totalBig)}, but ${formatInrFromPaise(heldBig)} is temporarily on hold. Your available balance is ${formatInrFromPaise(availableBig)}.`
                            : "Insufficient available balance for this transfer."}
                      </p>
                      {wallet && (
                        <p className="text-xs text-rose-700">
                          Updated available balance: <strong>{formatInrFromPaise(availableBig)}</strong>
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-slate-600">Beneficiary</dt>
                    <dd className="font-medium text-slate-900">
                      {review.beneficiary.nickname} ({review.beneficiary.walletCode})
                    </dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-slate-600">Amount (Simulated INR)</dt>
                    <dd className="text-base font-bold text-[#0f2942]">
                      {formatInrFromPaise(review.amountPaise)}
                    </dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-slate-600">Description</dt>
                    <dd className="text-slate-800">{review.description || "—"}</dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-slate-600">Reference Key</dt>
                    <dd className="font-mono text-xs text-slate-500">{review.idempotencyKey}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={transferMutation.isPending}
                    onClick={() => {
                      transferMutation.reset();
                      setReview(null);
                    }}
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Edit Details
                  </Button>
                  <Button
                    type="button"
                    disabled={transferMutation.isPending || reviewExceedsCurrentAvailable}
                    onClick={() => transferMutation.mutate(review)}
                  >
                    <Send className="h-4 w-4" />
                    {transferMutation.isPending ? "Processing Transfer..." : "Confirm & Send"}
                  </Button>
                </div>
              </div>
            )}

            {!completedTx && !review && (
              <>
                {beneficiariesQuery.isLoading ? (
                  <p className="py-6 text-sm text-slate-500">Loading saved beneficiaries...</p>
                ) : !beneficiariesQuery.data || beneficiariesQuery.data.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
                    <p className="font-medium text-slate-900">No Beneficiaries Saved</p>
                    <p className="mt-1">Add a recipient wallet code first before sending simulated funds.</p>
                    <Link
                      href="/customer/beneficiaries"
                      className="mt-3 inline-flex rounded-lg bg-[#0f2942] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
                    >
                      Manage Beneficiaries
                    </Link>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit(onPrepareReview)} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="beneficiaryId">Recipient Beneficiary</Label>
                      <select
                        id="beneficiaryId"
                        aria-invalid={Boolean(errors.beneficiaryId)}
                        className="flex h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f2942]"
                        {...register("beneficiaryId")}
                      >
                        <option value="">Select a saved beneficiary...</option>
                        {beneficiariesQuery.data.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.nickname} — {b.recipientName} ({b.walletCode})
                          </option>
                        ))}
                      </select>
                      {errors.beneficiaryId && (
                        <p className="text-xs text-rose-600">{errors.beneficiaryId.message}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="amountInr">Amount (INR — Simulated)</Label>
                      <Input
                        id="amountInr"
                        inputMode="decimal"
                        placeholder="500.00"
                        aria-invalid={Boolean(errors.amountInr || exceedsAvailable)}
                        {...register("amountInr")}
                      />
                      {errors.amountInr && (
                        <p className="text-xs text-rose-600">{errors.amountInr.message}</p>
                      )}
                      {!errors.amountInr && insufficientBalanceHint && (
                        <p role="alert" className="text-xs font-medium text-rose-700">
                          {insufficientBalanceHint}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="description">Description (Optional)</Label>
                      <Input
                        id="description"
                        placeholder="Simulated invoice settlement"
                        aria-invalid={Boolean(errors.description)}
                        {...register("description")}
                      />
                      {errors.description && (
                        <p className="text-xs text-rose-600">{errors.description.message}</p>
                      )}
                    </div>

                    <Button
                      type="submit"
                      className="w-full sm:w-auto"
                      disabled={walletQuery.isLoading || !wallet || exceedsAvailable}
                    >
                      Review Transfer
                    </Button>
                  </form>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card className="h-fit border-slate-200">
          <CardHeader>
            <CardTitle className="text-base text-[#0f2942]">Available Balance</CardTitle>
            <CardDescription>Maximum spendable amount for transfers</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-2xl font-bold text-[#0f2942]">
              {walletQuery.isLoading ? "Loading..." : wallet ? formatInrFromPaise(availableBig) : "—"}
            </p>
            {wallet && (
              <div className="space-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Total Wallet Balance</span>
                  <span className="font-medium text-slate-900">{formatInrFromPaise(totalBig)}</span>
                </div>
                <div className="flex justify-between text-amber-800">
                  <span className="flex items-center gap-1">
                    <Lock className="h-3 w-3" /> Held / Reserved
                  </span>
                  <span className="font-medium">{formatInrFromPaise(heldBig)}</span>
                </div>
              </div>
            )}
            {wallet && heldBig > 0n && (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                Held funds are temporarily unavailable.{" "}
                <Link href="/customer/wallet" className="font-semibold underline">
                  View holds
                </Link>
              </p>
            )}
            <p className="text-xs text-slate-500">
              Wallet Code: <code>{wallet?.walletCode ?? "—"}</code>
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
