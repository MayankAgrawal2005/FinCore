"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { z } from "zod";
import { DisputeStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import type { TransactionItem } from "@/app/customer/page";

interface DisputeItem {
  id: string;
  disputeReference: string;
  transactionId: string;
  transactionReference: string;
  amountPaise: string;
  reason: string;
  status: string;
  resolutionNote: string | null;
  createdAt: string;
}

const disputeSchema = z.object({
  transactionId: z.string().uuid("Select an eligible transaction"),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
});

type DisputeFormValues = z.infer<typeof disputeSchema>;

export default function CustomerDisputesPage() {
  const queryClient = useQueryClient();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<DisputeFormValues>({
    resolver: zodResolver(disputeSchema),
    defaultValues: { transactionId: "", reason: "" },
  });

  const txQuery = useQuery({
    queryKey: ["transactions", "for-dispute"],
    queryFn: () =>
      apiRequest<{ transactions: TransactionItem[] }>("/api/v1/transactions?limit=25&page=1").then(
        (r) => r.transactions
      ),
  });

  const disputesQuery = useQuery({
    queryKey: ["customer-disputes"],
    queryFn: () =>
      apiRequest<{ disputes: DisputeItem[] }>("/api/v1/disputes").then((r) => r.disputes),
  });

  const submitDispute = useMutation({
    mutationFn: (values: DisputeFormValues) =>
      apiRequest<{ dispute: DisputeItem }>("/api/v1/disputes", {
        method: "POST",
        body: JSON.stringify(values),
      }),
    onSuccess: () => {
      reset();
      void queryClient.invalidateQueries({ queryKey: ["customer-disputes"] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Disputes</h1>
        <p className="text-sm text-slate-600">
          Raise and track disputes on simulated transactions belonging to your wallet.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="border-slate-200 lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <ShieldAlert className="h-4 w-4" />
              Submit a Dispute
            </CardTitle>
            <CardDescription>Select a transaction and describe the issue.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {submitDispute.isError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {submitDispute.error instanceof ApiError
                    ? submitDispute.error.message
                    : "Unable to submit dispute"}
                </span>
              </div>
            )}

            <form
              onSubmit={handleSubmit((values) => submitDispute.mutate(values))}
              className="space-y-4"
              noValidate
            >
              <div className="space-y-1.5">
                <Label htmlFor="transactionId">Eligible Transaction</Label>
                <select
                  id="transactionId"
                  aria-invalid={Boolean(errors.transactionId)}
                  className="flex h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  {...register("transactionId")}
                >
                  <option value="">Select transaction...</option>
                  {(txQuery.data ?? []).map((tx) => (
                    <option key={tx.id} value={tx.id}>
                      {tx.reference} — {formatInrFromPaise(tx.amountPaise)} ({tx.status})
                    </option>
                  ))}
                </select>
                {errors.transactionId && (
                  <p className="text-xs text-rose-600">{errors.transactionId.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reason">Dispute Reason</Label>
                <textarea
                  id="reason"
                  rows={4}
                  placeholder="Describe why this simulated transaction should be reviewed..."
                  aria-invalid={Boolean(errors.reason)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f2942]"
                  {...register("reason")}
                />
                {errors.reason && <p className="text-xs text-rose-600">{errors.reason.message}</p>}
              </div>

              <Button type="submit" className="w-full" disabled={submitDispute.isPending}>
                {submitDispute.isPending ? "Submitting..." : "Submit Dispute"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="border-slate-200 lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base text-[#0f2942]">Submitted Disputes</CardTitle>
            <CardDescription>Track operations review progress and resolution notes</CardDescription>
          </CardHeader>
          <CardContent>
            {disputesQuery.isLoading ? (
              <p className="py-6 text-center text-sm text-slate-500">Loading disputes...</p>
            ) : disputesQuery.isError ? (
              <p role="alert" className="py-6 text-center text-sm text-rose-700">
                Unable to load disputes.
              </p>
            ) : !disputesQuery.data || disputesQuery.data.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No disputes raised yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {disputesQuery.data.map((d) => (
                  <li key={d.id} className="rounded-lg border border-slate-200 p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-semibold text-[#0f2942]">
                          {d.disputeReference}
                        </span>
                        <span className="ml-2 text-xs text-slate-500">
                          on {d.transactionReference} ({formatInrFromPaise(d.amountPaise)})
                        </span>
                      </div>
                      <DisputeStatusBadge status={d.status} />
                    </div>
                    <p className="mt-2 text-slate-700">{d.reason}</p>
                    {d.resolutionNote && (
                      <p className="mt-2 rounded bg-slate-50 p-2 text-xs text-slate-600">
                        <strong>Operations Note:</strong> {d.resolutionNote}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
