import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ServiceStatus } from "@/components/service-status";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 space-y-4 border-b border-slate-200 pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning">Simulated Platform — Educational Use Only</Badge>
          <Badge variant="outline">Phase 00 Foundation</Badge>
        </div>
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-slate-900 p-2.5 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">FinCore</h1>
            <p className="mt-1 text-base text-slate-600">
              Simulated Digital Wallet, Double-Entry Ledger &amp; Payment Processing Platform. No real
              funds, live banking credentials, or real KYC data are used.
            </p>
          </div>
        </div>
      </header>

      <ServiceStatus />

      <footer className="mt-10 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        <p className="font-medium text-slate-900">Development Status</p>
        <p className="mt-1">
          Foundation scaffold verified on branch <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">chore/00-project-setup</code>.
          Customer and operations financial modules will be implemented sequentially starting in Assessment 01.
        </p>
      </footer>
    </main>
  );
}
