"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Landmark,
  LayoutDashboard,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  Users,
} from "lucide-react";
import { AppShell, type NavItem } from "@/components/app-shell";
import { isStaffRole, useAuth } from "@/hooks/use-auth";
import { getRoleConfig } from "@/lib/rbac";

function navIconForHref(href: string): React.ReactNode {
  switch (href) {
    case "/operations":
      return <LayoutDashboard className="h-4 w-4" />;
    case "/operations/transactions":
      return <Activity className="h-4 w-4" />;
    case "/operations/adjustments":
      return <RotateCcw className="h-4 w-4" />;
    case "/operations/risk-alerts":
      return <AlertTriangle className="h-4 w-4" />;
    case "/operations/disputes":
      return <ShieldAlert className="h-4 w-4" />;
    case "/operations/reports":
      return <BarChart3 className="h-4 w-4" />;
    case "/operations/finance":
      return <Landmark className="h-4 w-4" />;
    case "/operations/customers":
      return <Users className="h-4 w-4" />;
    case "/operations/admin":
      return <UserCog className="h-4 w-4" />;
    case "/operations/audit":
      return <ShieldCheck className="h-4 w-4" />;
    default:
      return <LayoutDashboard className="h-4 w-4" />;
  }
}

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
            The Staff Console is restricted to authorized FinCore staff roles.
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

  const roleConfig = getRoleConfig(user.role);
  const navItems: NavItem[] = roleConfig.navItems.map((item) => ({
    href: item.href,
    label: item.label,
    icon: navIconForHref(item.href),
  }));

  return (
    <AppShell
      portalTitle={roleConfig.consoleTitle}
      portalSubtitle={roleConfig.subtitle}
      user={user}
      navItems={navItems}
    >
      {children}
    </AppShell>
  );
}
