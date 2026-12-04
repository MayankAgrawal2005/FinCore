import Link from "next/link";
import { ArrowRight, ShieldCheck, UserPlus, LogIn } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ServiceStatus } from "@/components/service-status";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 space-y-5 border-b border-slate-200 pb-8">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning">Simulated Finance Platform — No Real Money</Badge>
          <Badge variant="outline">Simulated Platform — Educational Use Only</Badge>
        </div>

        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-[#0f2942] p-3 text-white">
              <ShieldCheck className="h-7 w-7" />
            </div>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-[#0f2942]">FinCore</h1>
              <p className="mt-1 max-w-2xl text-base text-slate-600">
                Simulated Digital Wallet, Double-Entry Ledger &amp; Payment Processing Platform. No
                real funds, live banking credentials, or real KYC data are used.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-lg bg-[#0f2942] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#173b5e]"
            >
              <LogIn className="h-4 w-4" />
              Sign In
            </Link>
            <Link
              href="/register"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 shadow-sm transition hover:bg-slate-50"
            >
              <UserPlus className="h-4 w-4" />
              Create Customer Account
            </Link>
          </div>
        </div>
      </header>

      <ServiceStatus />

      <section className="mt-8 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-[#0f2942]">Customer Portal</h2>
          <p className="mt-1 text-sm text-slate-600">
            View simulated INR wallet balances, manage beneficiaries, send simulated transfers,
            inspect transaction history, and raise disputes.
          </p>
          <Link
            href="/customer"
            className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-[#0f2942] hover:underline"
          >
            Open Customer Dashboard
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-[#0f2942]">Operations Portal</h2>
          <p className="mt-1 text-sm text-slate-600">
            Authorized staff console for transaction monitoring, dispute lifecycle management, and
            database-backed financial reports.
          </p>
          <Link
            href="/operations"
            className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-[#0f2942] hover:underline"
          >
            Open Operations Console
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </main>
  );
}
