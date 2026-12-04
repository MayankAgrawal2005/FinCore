"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, CreditCard, Info, XCircle } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise, parseRupeesToPaise } from "@/lib/money";

const createIntentSchema = z.object({
  amountInr: z
    .string()
    .trim()
    .refine((val) => parseRupeesToPaise(val) !== null, {
      message: "Enter a valid positive INR amount (up to 2 decimals, e.g. 500.00)",
    }),
});

type CreateIntentFormValues = z.infer<typeof createIntentSchema>;

interface PaymentIntentItem {
  id: string;
  reference: string;
  walletId: string;
  walletCode: string;
  amountPaise: string;
  currency: string;
  status: "pending" | "processing" | "succeeded" | "failed" | "cancelled";
  provider: string;
  providerReference: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PaymentIntentListResponse {
  simulatedPlatform: boolean;
  activeProvider?: string;
  razorpayKeyId?: string | null;
  providerIntegrationPending: boolean;
  paymentIntents: PaymentIntentItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface RazorpayOrderPayload {
  orderId: string;
  amountPaise: string;
  currency: "INR";
  keyId: string;
}

interface RazorpayHandlerResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, cb: (res: { error?: { description?: string; metadata?: { payment_id?: string } } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `pi-${crypto.randomUUID()}`;
  }
  return `pi-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function intentBadgeVariant(status: PaymentIntentItem["status"]): "warning" | "secondary" | "success" | "destructive" | "outline" {
  switch (status) {
    case "pending":
      return "warning";
    case "processing":
      return "secondary";
    case "succeeded":
      return "success";
    case "failed":
      return "destructive";
    case "cancelled":
    default:
      return "outline";
  }
}

export default function CustomerPaymentIntentsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [lastCreated, setLastCreated] = React.useState<PaymentIntentItem | null>(null);
  const [actionSuccess, setActionSuccess] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [verifyingId, setVerifyingId] = React.useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["payment-intents", page],
    queryFn: () =>
      apiRequest<PaymentIntentListResponse>(`/api/v1/payment-intents?page=${page}&limit=10`),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateIntentFormValues>({
    resolver: zodResolver(createIntentSchema),
    defaultValues: { amountInr: "" },
  });

  async function openRazorpayCheckout(params: {
    intent: PaymentIntentItem;
    orderId: string;
    keyId: string;
  }): Promise<void> {
    setActionError(null);
    setActionSuccess(null);
    const loaded = await loadRazorpayScript();
    if (!loaded || !window.Razorpay) {
      setActionError("Unable to load Razorpay Checkout script. Check your network connection and retry.");
      return;
    }

    const rzp = new window.Razorpay({
      key: params.keyId,
      amount: Number(params.intent.amountPaise),
      currency: "INR",
      name: "FinCore (Simulated INR)",
      description: `Top-up ${params.intent.reference} (Test Mode)`,
      order_id: params.orderId,
      notes: {
        fincore_payment_intent_id: params.intent.id,
        reference: params.intent.reference,
      },
      theme: { color: "#0f2942" },
      handler: async (response: RazorpayHandlerResponse) => {
        setVerifyingId(params.intent.id);
        try {
          const verified = await apiRequest<{
            settled: boolean;
            alreadySettled: boolean;
            transactionReference?: string;
          }>(`/api/v1/payment-intents/${params.intent.id}/razorpay/verify`, {
            method: "POST",
            body: JSON.stringify(response),
          });
          setActionSuccess(
            verified.alreadySettled
              ? `Payment ${params.intent.reference} was already verified and settled cleanly.`
              : `Payment verified cleanly via Razorpay Test API. Wallet credited (tx ${verified.transactionReference ?? params.intent.reference}).`
          );
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["payment-intents"] }),
            queryClient.invalidateQueries({ queryKey: ["wallet"] }),
            queryClient.invalidateQueries({ queryKey: ["transactions"] }),
          ]);
        } catch (err) {
          setActionError(err instanceof ApiError ? err.message : "Backend payment signature/API verification failed");
        } finally {
          setVerifyingId(null);
        }
      },
      modal: {
        ondismiss: () => {
          setActionError("Checkout dismissed before completion. Wallet balance was not credited.");
        },
      },
    });

    rzp.on("payment.failed", async (failure) => {
      const msg = failure.error?.description ?? "Razorpay test payment failed";
      try {
        await apiRequest(`/api/v1/payment-intents/${params.intent.id}/fail`, {
          method: "POST",
          body: JSON.stringify({
            reason: msg,
            providerPaymentId: failure.error?.metadata?.payment_id,
          }),
        });
        await queryClient.invalidateQueries({ queryKey: ["payment-intents"] });
      } catch {
        // Ignore secondary logging error
      }
      setActionError(`Payment failed: ${msg}`);
    });

    rzp.open();
  }

  const createMutation = useMutation({
    mutationFn: (values: CreateIntentFormValues) => {
      const amountPaise = parseRupeesToPaise(values.amountInr);
      if (!amountPaise) {
        throw new Error("Invalid INR amount");
      }
      return apiRequest<{
        simulatedPlatform: boolean;
        providerIntegrationPending: boolean;
        paymentIntent: PaymentIntentItem;
        razorpayOrder?: RazorpayOrderPayload | null;
      }>("/api/v1/payment-intents", {
        method: "POST",
        body: JSON.stringify({
          amountPaise,
          currency: "INR",
          idempotencyKey: generateIdempotencyKey(),
        }),
      });
    },
    onSuccess: async (data) => {
      setActionError(null);
      setActionSuccess(null);
      setLastCreated(data.paymentIntent);
      reset({ amountInr: "" });
      await queryClient.invalidateQueries({ queryKey: ["payment-intents"] });
      if (data.razorpayOrder && data.paymentIntent.status === "pending") {
        await openRazorpayCheckout({
          intent: data.paymentIntent,
          orderId: data.razorpayOrder.orderId,
          keyId: data.razorpayOrder.keyId,
        });
      }
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Failed to create payment intent");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ simulatedPlatform: boolean; paymentIntent: PaymentIntentItem }>(
        `/api/v1/payment-intents/${id}/cancel`,
        { method: "POST" }
      ),
    onSuccess: async () => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ["payment-intents"] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Failed to cancel payment intent");
    },
  });

  const isPendingConfig = listQuery.data?.providerIntegrationPending ?? true;
  const razorpayKeyId = listQuery.data?.razorpayKeyId ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Add Money &amp; Top-Up Payment Intents</h1>
        <p className="text-sm text-slate-600">
          Fund your simulated INR wallet via Razorpay Test Mode orders with backend signature verification.
        </p>
      </div>

      {isPendingConfig ? (
        <div
          role="note"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Provider Integration Pending (Assessment 08)</p>
            <p className="mt-0.5 text-amber-800">
              Creating a simulated payment intent records a <span className="font-mono">pending</span> intent only.
              Configure Razorpay Test Mode keys on the backend to launch sandbox checkout.
            </p>
          </div>
        </div>
      ) : (
        <div
          role="note"
          className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
          <div>
            <p className="font-semibold">Razorpay Test Mode Active (Sandbox Only)</p>
            <p className="mt-0.5 text-emerald-800">
              Top-up orders use Razorpay Test Mode credentials only. Wallets are credited exclusively after server-side
              HMAC verification and Razorpay API confirmation of captured status.
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {lastCreated && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>
            Created simulated payment intent <span className="font-mono font-semibold">{lastCreated.reference}</span>{" "}
            for {formatInrFromPaise(lastCreated.amountPaise)} (status: {lastCreated.status}).
          </span>
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
            <CreditCard className="h-4 w-4" />
            New Simulated Top-Up Intent
          </CardTitle>
          <CardDescription>Specify the simulated INR amount you intend to top up later.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleSubmit((values) => createMutation.mutate(values))}
            className="flex flex-wrap items-end gap-4"
            noValidate
          >
            <div className="min-w-[240px] flex-1 space-y-1.5">
              <Label htmlFor="pi-amount-inr">Amount (Simulated INR)</Label>
              <Input
                id="pi-amount-inr"
                placeholder="e.g. 500.00"
                inputMode="decimal"
                {...register("amountInr")}
              />
              {errors.amountInr && (
                <p role="alert" className="text-xs text-rose-700">
                  {errors.amountInr.message}
                </p>
              )}
            </div>

            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Creating Intent..." : "Create Payment Intent"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Your Payment Intents</CardTitle>
          <CardDescription>Track or cancel pending simulated top-up intents</CardDescription>
        </CardHeader>
        <CardContent>
          {listQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading payment intents...</p>
          ) : listQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              Unable to load payment intents.
            </p>
          ) : !listQuery.data || listQuery.data.paymentIntents.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No payment intents created yet.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Amount (Simulated)</th>
                      <th className="py-2.5 pr-4">Provider Mode</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Created</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {listQuery.data.paymentIntents.map((intent) => {
                      const canCancel = intent.status === "pending" || intent.status === "processing";
                      return (
                        <tr key={intent.id}>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-800">{intent.reference}</td>
                          <td className="py-3 pr-4 font-semibold text-[#0f2942]">
                            {formatInrFromPaise(intent.amountPaise)}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-600">{intent.provider}</td>
                          <td className="py-3 pr-4">
                            <Badge variant={intentBadgeVariant(intent.status)} className="capitalize">
                              {intent.status}
                            </Badge>
                          </td>
                          <td className="py-3 pr-4 text-xs text-slate-600">
                            {new Date(intent.createdAt).toLocaleString("en-IN")}
                          </td>
                          <td className="py-3 text-right">
                            {canCancel ? (
                              <div className="inline-flex items-center gap-2">
                                {razorpayKeyId && intent.providerReference?.startsWith("order_") && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={verifyingId === intent.id}
                                    onClick={() =>
                                      void openRazorpayCheckout({
                                        intent,
                                        orderId: intent.providerReference!,
                                        keyId: razorpayKeyId,
                                      })
                                    }
                                  >
                                    {verifyingId === intent.id ? "Verifying..." : "Pay with Razorpay"}
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={cancelMutation.isPending}
                                  onClick={() => cancelMutation.mutate(intent.id)}
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  Cancel Intent
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 text-sm text-slate-600">
                <span>
                  Page {listQuery.data.pagination.page} of {listQuery.data.pagination.totalPages} (
                  {listQuery.data.pagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page >= listQuery.data.pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
