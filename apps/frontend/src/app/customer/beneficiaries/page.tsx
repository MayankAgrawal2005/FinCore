"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Trash2, UserPlus } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest } from "@/lib/api";

export interface BeneficiaryItem {
  id: string;
  nickname: string;
  recipientWalletId: string;
  walletCode: string;
  walletStatus: string;
  recipientName: string;
  createdAt: string;
}

const addBeneficiarySchema = z.object({
  walletCode: z.string().trim().min(4, "Enter a valid wallet code (e.g. FCW-100002)").max(40),
  nickname: z.string().trim().min(2, "Nickname must be at least 2 characters").max(80),
});

type AddBeneficiaryForm = z.infer<typeof addBeneficiarySchema>;

export default function BeneficiariesPage() {
  const queryClient = useQueryClient();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddBeneficiaryForm>({
    resolver: zodResolver(addBeneficiarySchema),
  });

  const beneficiariesQuery = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () =>
      apiRequest<{ beneficiaries: BeneficiaryItem[] }>("/api/v1/beneficiaries").then(
        (r) => r.beneficiaries
      ),
  });

  const addMutation = useMutation({
    mutationFn: (values: AddBeneficiaryForm) =>
      apiRequest<{ beneficiary: BeneficiaryItem }>("/api/v1/beneficiaries", {
        method: "POST",
        body: JSON.stringify(values),
      }),
    onSuccess: () => {
      reset();
      void queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ deletedId: string }>(`/api/v1/beneficiaries/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Beneficiaries</h1>
        <p className="text-sm text-slate-600">
          Save verified FinCore customer wallet codes for quick simulated INR transfers.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="border-slate-200 lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <UserPlus className="h-4 w-4" />
              Add Beneficiary
            </CardTitle>
            <CardDescription>Enter an active FinCore wallet code (e.g. FCW-100002).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {addMutation.isError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {addMutation.error instanceof ApiError
                    ? addMutation.error.message
                    : "Could not add beneficiary"}
                </span>
              </div>
            )}

            <form
              onSubmit={handleSubmit((values) => addMutation.mutate(values))}
              className="space-y-4"
              noValidate
            >
              <div className="space-y-1.5">
                <Label htmlFor="walletCode">Wallet Code</Label>
                <Input
                  id="walletCode"
                  placeholder="FCW-100002"
                  aria-invalid={Boolean(errors.walletCode)}
                  {...register("walletCode")}
                />
                {errors.walletCode && (
                  <p className="text-xs text-rose-600">{errors.walletCode.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nickname">Nickname</Label>
                <Input
                  id="nickname"
                  placeholder="Priya Nair"
                  aria-invalid={Boolean(errors.nickname)}
                  {...register("nickname")}
                />
                {errors.nickname && (
                  <p className="text-xs text-rose-600">{errors.nickname.message}</p>
                )}
              </div>

              <Button type="submit" className="w-full" disabled={addMutation.isPending}>
                {addMutation.isPending ? "Saving..." : "Save Beneficiary"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="border-slate-200 lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base text-[#0f2942]">Saved Beneficiaries</CardTitle>
            <CardDescription>Recipients linked to your customer profile</CardDescription>
          </CardHeader>
          <CardContent>
            {beneficiariesQuery.isLoading ? (
              <p className="py-6 text-center text-sm text-slate-500">Loading beneficiaries...</p>
            ) : beneficiariesQuery.isError ? (
              <p role="alert" className="py-6 text-center text-sm text-rose-700">
                Failed to load beneficiaries.
              </p>
            ) : !beneficiariesQuery.data || beneficiariesQuery.data.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No beneficiaries saved yet. Add a valid wallet code to begin.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {beneficiariesQuery.data.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{b.nickname}</p>
                      <p className="text-xs text-slate-500">
                        {b.recipientName} • <code className="rounded bg-slate-100 px-1 py-0.5">{b.walletCode}</code>
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={removeMutation.isPending}
                      onClick={() => removeMutation.mutate(b.id)}
                      aria-label={`Remove ${b.nickname}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      Remove
                    </Button>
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
