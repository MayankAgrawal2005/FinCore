"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ShieldAlert, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth, type UserRole } from "@/hooks/use-auth";
import { ApiError, apiRequest } from "@/lib/api";

interface AdminUserRow {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  mfaEnabled: boolean;
  fullName: string;
  walletCode: string | null;
}

interface AdminSessionRow {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
}

interface AuditLogRow {
  id: string;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  createdAt: string;
}

export default function OperationsAdminPage() {
  const { data: user } = useAuth();
  const isPlatformAdmin = user?.role === "platform_admin";
  const queryClient = useQueryClient();
  const [banner, setBanner] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ["admin-users"],
    enabled: isPlatformAdmin,
    queryFn: () => apiRequest<{ users: AdminUserRow[] }>("/api/v1/admin/users").then((r) => r.users),
  });

  const sessionsQuery = useQuery({
    queryKey: ["admin-sessions"],
    enabled: isPlatformAdmin,
    queryFn: () => apiRequest<{ sessions: AdminSessionRow[] }>("/api/v1/admin/sessions").then((r) => r.sessions),
  });

  const auditQuery = useQuery({
    queryKey: ["admin-audit-logs"],
    enabled: Boolean(
      user && ["platform_admin", "finance_admin", "operations_analyst"].includes(user.role)
    ),
    queryFn: () => apiRequest<{ auditLogs: AuditLogRow[] }>("/api/v1/admin/audit-logs").then((r) => r.auditLogs),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: UserRole }) =>
      apiRequest(`/api/v1/admin/users/${id}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }),
    onSuccess: async () => {
      setErrorMsg(null);
      setBanner("User role updated and recorded in immutable audit logs.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-users"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-audit-logs"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to update role");
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest(`/api/v1/admin/sessions/${sessionId}/revoke`, { method: "POST" }),
    onSuccess: async () => {
      setErrorMsg(null);
      setBanner("Target user session revoked.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-audit-logs"] }),
      ]);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to revoke session");
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Admin, Sessions &amp; Audit Logs</h1>
        <p className="text-sm text-slate-600">
          Platform role administration, active session revocation, and append-only security audit trail.
        </p>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{banner}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {errorMsg}
        </div>
      )}

      {isPlatformAdmin ? (
        <>
          <Card className="border-slate-200">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
                <Users className="h-4 w-4" />
                User &amp; Role Management
              </CardTitle>
              <CardDescription>Server-enforced five-role RBAC directory</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">User</th>
                    <th className="py-2 pr-4">Wallet</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(usersQuery.data ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium text-slate-900">{row.fullName}</p>
                        <p className="text-xs text-slate-500">{row.email}</p>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">{row.walletCode ?? "Staff"}</td>
                      <td className="py-2.5 pr-4">
                        <select
                          aria-label={`Role for ${row.email}`}
                          value={row.role}
                          disabled={row.id === user?.userId || roleMutation.isPending}
                          onChange={(e) =>
                            roleMutation.mutate({ id: row.id, role: e.target.value as UserRole })
                          }
                          className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                        >
                          <option value="customer">customer</option>
                          <option value="support_agent">support_agent</option>
                          <option value="operations_analyst">operations_analyst</option>
                          <option value="finance_admin">finance_admin</option>
                          <option value="platform_admin">platform_admin</option>
                        </select>
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={row.isActive ? "success" : "destructive"}>
                          {row.isActive ? "Active" : "Disabled"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card className="border-slate-200">
            <CardHeader>
              <CardTitle className="text-base text-[#0f2942]">Active Sessions</CardTitle>
              <CardDescription>Revoke compromised or stale user sessions immediately</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(sessionsQuery.data ?? []).map((sess) => (
                    <tr key={sess.id}>
                      <td className="py-2.5 pr-4 text-xs text-slate-800">{sess.email}</td>
                      <td className="py-2.5 pr-4 text-xs capitalize text-slate-600">
                        {sess.role.replace("_", " ")}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={sess.isActive ? "success" : "outline"}>
                          {sess.isActive ? "Active" : "Revoked"}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right">
                        {sess.isActive && (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(sess.id)}
                          >
                            Revoke Session
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>User role and session administration is restricted to platform_admin.</span>
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Security Audit Logs (Immutable)</CardTitle>
          <CardDescription>Recent authentication, role, and financial control events</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2 pr-4">Timestamp</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Entity</th>
                <th className="py-2">Request ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(auditQuery.data ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2.5 pr-4 text-xs text-slate-600">
                    {new Date(entry.createdAt).toLocaleString("en-IN")}
                  </td>
                  <td className="py-2.5 pr-4 text-xs text-slate-800">{entry.actorEmail ?? "System"}</td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-[#0f2942]">{entry.action}</td>
                  <td className="py-2.5 pr-4 text-xs text-slate-600">{entry.entityType}</td>
                  <td className="py-2.5 font-mono text-[11px] text-slate-500">{entry.requestId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
