"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  CreditCard,
  FileSpreadsheet,
  History,
  KeyRound,
  LayoutDashboard,
  ShieldAlert,
  Users,
  Wallet,
} from "lucide-react";
import { AppShell, type NavItem } from "@/components/app-shell";
import { isStaffRole, useAuth } from "@/hooks/use-auth";

const customerNavItems: NavItem[] = [
  { href: "/customer", label: "Overview", icon: <LayoutDashboard className="h-4 w-4" /> },
  { href: "/customer/wallet", label: "Wallet", icon: <Wallet className="h-4 w-4" /> },
  { href: "/customer/beneficiaries", label: "Beneficiaries", icon: <Users className="h-4 w-4" /> },
  { href: "/customer/send", label: "Send Money", icon: <ArrowLeftRight className="h-4 w-4" /> },
  { href: "/customer/transactions", label: "Transaction History", icon: <History className="h-4 w-4" /> },
  { href: "/customer/statements", label: "Statements", icon: <FileSpreadsheet className="h-4 w-4" /> },
  { href: "/customer/payment-intents", label: "Top-Up Intents", icon: <CreditCard className="h-4 w-4" /> },
  { href: "/customer/disputes", label: "Disputes", icon: <ShieldAlert className="h-4 w-4" /> },
  { href: "/customer/security", label: "Security & Sessions", icon: <KeyRound className="h-4 w-4" /> },
];

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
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
        Verifying customer session...
      </div>
    );
  }

  if (isStaffRole(user.role)) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-[#0f2942]">Staff Account Detected</h1>
          <p className="mt-2 text-sm text-slate-600">
            You are signed in as <span className="font-medium">{user.role.replace("_", " ")}</span>.
            Staff accounts operate in the Operations Console.
          </p>
          <Link
            href="/operations"
            className="mt-4 inline-flex rounded-lg bg-[#0f2942] px-4 py-2 text-sm font-medium text-white hover:bg-[#173b5e]"
          >
            Go to Operations Console
          </Link>
        </div>
      </main>
    );
  }

  return (
    <AppShell
      portalTitle="Customer Banking"
      portalSubtitle="Simulated INR Wallet & Transfers"
      user={user}
      navItems={customerNavItems}
    >
      {children}
    </AppShell>
  );
}
