"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Users } from "lucide-react";
import { RoleAccessDenied } from "@/components/role-access-denied";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import { getPermissions, getRoleConfig } from "@/lib/rbac";

interface CustomerRow {
  id: string;
  email: string;
  fullName: string;
  kycStatus: string;
  walletId: string | null;
  walletCode: string | null;
  walletStatus: string | null;
  balancePaise: string | null;
  heldBalancePaise: string | null;
  createdAt: string;
}

export default function OperationsCustomersPage() {
  const { data: user } = useAuth();
  const perms = getPermissions(user?.role);
  const roleConfig = getRoleConfig(user?.role);
  const [search, setSearch] = React.useState("");

  const customersQuery = useQuery({
    queryKey: ["ops-customers", search],
    enabled: Boolean(user && perms.canViewCustomers),
    queryFn: () => {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
      return apiRequest<{ customers: CustomerRow[] }>(`/api/v1/operations/customers${qs}`).then(
        (r) => r.customers
      );
    },
  });

  if (user && !perms.canViewCustomers) {
    return (
      <RoleAccessDenied
        roleLabel={roleConfig.displayName}
        message="Customer directory and wallet lookup are outside the Platform Administrator boundary."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Customer Lookup</h1>
        <p className="text-sm text-slate-600">
          {perms.canViewCustomerBalances
            ? "Inspect synthetic customer profiles, KYC state, wallet codes, and ledger balances."
            : "Data-minimized support directory: profile, verification status, and wallet code lookup (balances hidden)."}
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              aria-label="Search customers"
              placeholder="Search by customer name, email, or FCW wallet code"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-[#0f2942]" /> Customer Accounts
          </CardTitle>
          <CardDescription>Up to 50 matching synthetic customer records.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {customersQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading customers...</p>
          ) : customersQuery.isError ? (
            <p role="alert" className="text-sm text-rose-600">
              {customersQuery.error instanceof Error
                ? customersQuery.error.message
                : "Failed to load customers."}
            </p>
          ) : (customersQuery.data ?? []).length === 0 ? (
            <p className="py-4 text-sm text-slate-500">No customers matched your query.</p>
          ) : (
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Customer</th>
                  <th className="py-2 pr-4">KYC Status</th>
                  <th className="py-2 pr-4">Wallet</th>
                  {perms.canViewCustomerBalances ? (
                    <>
                      <th className="py-2 pr-4 text-right">Ledger Balance</th>
                      <th className="py-2 text-right">Held Balance</th>
                    </>
                  ) : (
                    <th className="py-2 text-right">Wallet Status</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(customersQuery.data ?? []).map((cust) => (
                  <tr key={cust.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-medium text-slate-900">{cust.fullName}</p>
                      <p className="text-xs text-slate-500">{cust.email}</p>
                    </td>
                    <td className="py-2.5 pr-4">
                      <Badge variant="outline">{cust.kycStatus}</Badge>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs">{cust.walletCode ?? "-"}</td>
                    {perms.canViewCustomerBalances ? (
                      <>
                        <td className="py-2.5 pr-4 text-right font-semibold text-slate-900">
                          {formatInrFromPaise(cust.balancePaise ?? "0")}
                        </td>
                        <td className="py-2.5 text-right text-slate-700">
                          {formatInrFromPaise(cust.heldBalancePaise ?? "0")}
                        </td>
                      </>
                    ) : (
                      <td className="py-2.5 text-right">
                        <Badge variant="success">{cust.walletStatus ?? "N/A"}</Badge>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
