"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiRequest, setCsrfToken } from "@/lib/api";

interface SessionItem {
  id: string;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  revokedAt: string | null;
  isCurrent: boolean;
  isActive: boolean;
  createdAt: string;
}

export default function CustomerSecurityPage() {
  const { data: user } = useAuth();
  const queryClient = useQueryClient();
  const [mfaPassword, setMfaPassword] = React.useState("");
  const [banner, setBanner] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ["my-sessions"],
    queryFn: () => apiRequest<{ sessions: SessionItem[] }>("/api/v1/auth/sessions").then((r) => r.sessions),
  });

  const toggleMfaMutation = useMutation({
    mutationFn: (payload: { enable: boolean; currentPassword: string }) =>
      apiRequest<{ mfaEnabled: boolean }>("/api/v1/auth/mfa/toggle", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async (data) => {
      setErrorMsg(null);
      setMfaPassword("");
      setBanner(`Simulated MFA is now ${data.mfaEnabled ? "enabled" : "disabled"} on your account.`);
      await queryClient.invalidateQueries({ queryKey: ["auth-me"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to update simulated MFA setting");
    },
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ user: unknown; csrfToken: string }>("/api/v1/auth/refresh", { method: "POST" }),
    onSuccess: async (data) => {
      setErrorMsg(null);
      setCsrfToken(data.csrfToken);
      setBanner("Access and refresh session tokens rotated cleanly.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["auth-me"] }),
        queryClient.invalidateQueries({ queryKey: ["my-sessions"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Refresh rotation failed");
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<{ revoked: boolean }>(`/api/v1/auth/sessions/${sessionId}/revoke`, { method: "POST" }),
    onSuccess: async () => {
      setErrorMsg(null);
      setBanner("Session revoked.");
      await queryClient.invalidateQueries({ queryKey: ["my-sessions"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Unable to revoke session");
    },
  });

  const mfaEnabled = Boolean(user?.mfaEnabled);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Security &amp; Sessions</h1>
        <p className="text-sm text-slate-600">
          Manage simulated multi-factor authentication, rotating refresh sessions, and active logins.
        </p>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{banner}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-slate-200">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
                <KeyRound className="h-4 w-4" />
                Simulated MFA Verification
              </CardTitle>
              <CardDescription>
                Single-use random OTP challenge on login and sensitive actions (educational simulation).
              </CardDescription>
            </div>
            <Badge variant={mfaEnabled ? "success" : "secondary"}>
              {mfaEnabled ? "Enabled" : "Disabled"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="mfa-current-password">Confirm Password to Toggle MFA</Label>
              <Input
                id="mfa-current-password"
                type="password"
                placeholder="Enter current password"
                value={mfaPassword}
                onChange={(e) => setMfaPassword(e.target.value)}
              />
            </div>
            <Button
              type="button"
              disabled={!mfaPassword || toggleMfaMutation.isPending}
              onClick={() => toggleMfaMutation.mutate({ enable: !mfaEnabled, currentPassword: mfaPassword })}
            >
              {mfaEnabled ? "Disable Simulated MFA" : "Enable Simulated MFA"}
            </Button>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <ShieldCheck className="h-4 w-4" />
              Session Rotation
            </CardTitle>
            <CardDescription>
              Rotate your HttpOnly refresh token and mint a fresh access session cookie.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-slate-600">
              Current Session ID: <span className="font-mono">{user?.sessionId ?? "Active JWT Session"}</span>
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={refreshMutation.isPending}
              onClick={() => refreshMutation.mutate()}
            >
              <RefreshCw className="h-4 w-4" />
              {refreshMutation.isPending ? "Rotating..." : "Rotate Refresh Session"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Active &amp; Recent Sessions</CardTitle>
          <CardDescription>Revoke individual login sessions at any time</CardDescription>
        </CardHeader>
        <CardContent>
          {sessionsQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-slate-500">Loading sessions...</p>
          ) : !sessionsQuery.data || sessionsQuery.data.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No recorded sessions found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Session ID</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Created</th>
                    <th className="py-2 pr-4">Expires</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessionsQuery.data.map((sess) => (
                    <tr key={sess.id}>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                        {sess.id.slice(0, 8)}... {sess.isCurrent ? "(Current)" : ""}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={sess.isActive ? "success" : "outline"}>
                          {sess.isActive ? "Active" : "Revoked / Expired"}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        {new Date(sess.createdAt).toLocaleString("en-IN")}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        {new Date(sess.expiresAt).toLocaleString("en-IN")}
                      </td>
                      <td className="py-2.5 text-right">
                        {sess.isActive && !sess.isCurrent ? (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(sess.id)}
                          >
                            Revoke
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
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
