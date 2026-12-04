"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, AlertTriangle, BarChart3, LayoutDashboard, RotateCcw, ShieldAlert, UserCog } from "lucide-react";
import { AppShell, type NavItem } from "@/components/app-shell";
import { isStaffRole, useAuth } from "@/hooks/use-auth";

const opsNavItems: NavItem[] = [
  { href: "/operations", label: "Operations Overview", icon: <LayoutDashboard className="h-4 w-4" /> },
  { href: "/operations/transactions", label: "Transaction Monitoring", icon: <Activity className="h-4 w-4" /> },
  { href: "/operations/adjustments", label: "Refunds & Reversals", icon: <RotateCcw className="h-4 w-4" /> },
  { href: "/operations/risk-alerts", label: "Risk Alerts", icon: <AlertTriangle className="h-4 w-4" /> },
  { href: "/operations/disputes", label: "Dispute Management", icon: <ShieldAlert className="h-4 w-4" /> },
  { href: "/operations/reports", label: "Financial Reports", icon: <BarChart3 className="h-4 w-4" /> },
  { href: "/operations/admin", label: "Admin & Audit", icon: <UserCog className="h-4 w-4" /> },
];

export default function OperationsLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data: user, isLoading, isError } = useAuth();

  React.useEffect(() => {
    if (!isLoading && (isError || !user)) {
      router.replace("/login");
    }
  }, [isLoading, isError, user, router]);

  if (isLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Verifying operations session...
      </div>
    );
  }

  if (!isStaffRole(user.role)) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
        <div role="alert" className="max-w-md rounded-xl border border-rose-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-rose-700">Access Restricted</h1>
          <p className="mt-2 text-sm text-slate-600">
            The Operations Console is restricted to authorized FinCore staff roles.
          </p>
          <Link
            href="/customer"
            className="mt-4 inline-flex rounded-lg bg-[#0f2942] px-4 py-2 text-sm font-medium text-white hover:bg-[#173b5e]"
          >
            Return to Customer Dashboard
          </Link>
        </div>
      </main>
    );
  }

  return (
    <AppShell
      portalTitle="Operations Console"
      portalSubtitle="Simulated Monitoring, Disputes & Reports"
      user={user}
      navItems={opsNavItems}
    >
      {children}
    </AppShell>
  );
}
