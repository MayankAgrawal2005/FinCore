"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isStaffRole, type AuthUser } from "@/hooks/use-auth";
import { ApiError, apiRequest, setCsrfToken } from "@/lib/api";

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

interface LoginResponse {
  mfaRequired?: boolean;
  simulatedMfa?: boolean;
  challengeId?: string;
  simulatedOtpPreview?: string;
  user?: AuthUser;
  csrfToken?: string;
}

interface MfaVerifyResponse {
  user: AuthUser;
  csrfToken: string;
}

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [mfaChallenge, setMfaChallenge] = React.useState<{
    challengeId: string;
    simulatedOtpPreview?: string;
  } | null>(null);
  const [otpCode, setOtpCode] = React.useState("");

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const loginMutation = useMutation({
    mutationFn: (values: LoginFormValues) =>
      apiRequest<LoginResponse>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify(values),
      }),
    onSuccess: (data) => {
      if (data.mfaRequired && data.challengeId) {
        setMfaChallenge({
          challengeId: data.challengeId,
          simulatedOtpPreview: data.simulatedOtpPreview,
        });
        return;
      }
      if (data.user && data.csrfToken) {
        setCsrfToken(data.csrfToken);
        queryClient.setQueryData(["auth-me"], data.user);
        router.push(isStaffRole(data.user.role) ? "/operations" : "/customer");
      }
    },
  });

  const mfaMutation = useMutation({
    mutationFn: () =>
      apiRequest<MfaVerifyResponse>("/api/v1/auth/mfa/verify", {
        method: "POST",
        body: JSON.stringify({
          challengeId: mfaChallenge!.challengeId,
          otpCode: otpCode.trim(),
        }),
      }),
    onSuccess: (data) => {
      setCsrfToken(data.csrfToken);
      queryClient.setQueryData(["auth-me"], data.user);
      router.push(isStaffRole(data.user.role) ? "/operations" : "/customer");
    },
  });

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <Link href="/" className="flex items-center gap-2.5 text-[#0f2942]">
          <div className="rounded-lg bg-[#0f2942] p-2 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold tracking-tight">FinCore</span>
        </Link>
        <Badge variant="warning">Simulated Finance Platform — No Real Money</Badge>
      </div>

      <Card className="w-full max-w-md border-slate-200">
        <CardHeader>
          <CardTitle className="text-xl text-[#0f2942]">Sign in to FinCore</CardTitle>
          <CardDescription>
            Access your simulated INR customer wallet or authorized operations console.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {loginMutation.isError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {loginMutation.error instanceof ApiError
                  ? loginMutation.error.message
                  : "Unable to sign in right now. Please try again."}
              </span>
            </div>
          )}

          {mfaMutation.isError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {mfaMutation.error instanceof ApiError
                  ? mfaMutation.error.message
                  : "Invalid MFA verification code."}
              </span>
            </div>
          )}

          {mfaChallenge ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                mfaMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">Simulated MFA Challenge</p>
                {mfaChallenge.simulatedOtpPreview && (
                  <p className="mt-1">
                    One-time simulation code:{" "}
                    <span className="font-mono font-bold">{mfaChallenge.simulatedOtpPreview}</span>
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mfa-otp">6-Digit Verification Code</Label>
                <Input
                  id="mfa-otp"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Enter 6-digit code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setMfaChallenge(null);
                    setOtpCode("");
                  }}
                >
                  Back
                </Button>
                <Button type="submit" className="flex-1" disabled={mfaMutation.isPending}>
                  {mfaMutation.isPending ? "Verifying..." : "Verify & Sign In"}
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit((values) => loginMutation.mutate(values))} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="email">Email Address</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@fincore.demo"
                aria-invalid={Boolean(errors.email)}
                {...register("email")}
              />
              {errors.email && <p className="text-xs text-rose-600">{errors.email.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                aria-invalid={Boolean(errors.password)}
                {...register("password")}
              />
              {errors.password && <p className="text-xs text-rose-600">{errors.password.message}</p>}
            </div>

            <Button type="submit" className="w-full" disabled={loginMutation.isPending}>
              {loginMutation.isPending ? "Signing in..." : "Sign In"}
            </Button>
          </form>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <p className="font-medium text-slate-800">Local Seeded Demo Accounts (Synthetic)</p>
            <ul className="mt-1.5 space-y-1">
              <li>Customer 1: <code>aarav.customer@fincore.demo</code> (Wallet <code>FCW-100001</code>)</li>
              <li>Customer 2: <code>priya.customer@fincore.demo</code> (Wallet <code>FCW-100002</code>)</li>
              <li>Operations Analyst: <code>ops.analyst@fincore.demo</code></li>
            </ul>
          </div>

          <p className="text-center text-sm text-slate-600">
            New customer?{" "}
            <Link href="/register" className="font-medium text-[#0f2942] hover:underline">
              Create a simulated account
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
