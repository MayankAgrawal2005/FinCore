import Link from "next/link";
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  BookCheck,
  CreditCard,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

const features = [
  {
    step: "01",
    title: "INR Wallets & Transfers",
    description:
      "Atomic wallet-to-wallet transfers, beneficiary verification, and idempotency-safe payment processing.",
    icon: ArrowLeftRight,
  },
  {
    step: "02",
    title: "Razorpay Test Top-Ups",
    description:
      "Server-side order creation, HMAC checkout verification, raw-body webhooks, and duplicate protection.",
    icon: CreditCard,
  },
  {
    step: "03",
    title: "Double-Entry Ledger",
    description:
      "Immutable balanced postings, fund holds, settlement lifecycle tracking, and statement CSV exports.",
    icon: BookCheck,
  },
  {
    step: "04",
    title: "Risk & Security Controls",
    description:
      "Rule-based risk alerts, 5-role server RBAC, rotating refresh sessions, and 6-digit MFA checks.",
    icon: ShieldAlert,
  },
];

const steps = [
  {
    num: "01",
    title: "Create an Account",
    description: "Open a customer wallet profile or sign into an authorized operations staff account.",
  },
  {
    num: "02",
    title: "Fund Your Wallet",
    description: "Initiate a top-up order and settle funds safely after server-side Razorpay verification.",
  },
  {
    num: "03",
    title: "Transfer & Manage",
    description: "Send atomic INR transfers to verified beneficiaries, manage holds, or handle disputes.",
  },
  {
    num: "04",
    title: "Monitor & Reconcile",
    description: "Export ledger-backed statements, review risk alerts, and verify zero account mismatches.",
  },
];

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <nav
        aria-label="Primary Navigation"
        className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5 text-[#0f2942]">
            <div className="rounded-lg bg-[#0f2942] p-2 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight">FinCore</span>
          </Link>

          <div className="flex flex-wrap items-center gap-5 text-sm font-medium text-slate-600 sm:gap-7">
            <a href="#features" className="transition hover:text-[#0f2942]">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-[#0f2942]">
              How it works
            </a>
            <a href="#portals" className="transition hover:text-[#0f2942]">
              Portals
            </a>
            <Link href="/status" className="inline-flex items-center gap-1.5 transition hover:text-[#0f2942]">
              <Activity className="h-3.5 w-3.5 text-emerald-600" />
              System Status
            </Link>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 hover:text-[#0f2942]"
            >
              Sign In
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-[#0f2942] px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#173b5e]"
            >
              Get Started
            </Link>
          </div>
        </div>
      </nav>

      <main className="flex-1">
        {/* Hero Split Section */}
        <section className="border-b border-slate-200 bg-gradient-to-b from-white to-slate-50">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:px-8">
            <div className="space-y-6 lg:col-span-6">
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3.5 py-1 text-xs font-semibold text-[#0f2942] shadow-sm">
                Digital Wallet &amp; Double-Entry Ledger
              </span>

              <h1 className="text-4xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">
                Manage Wallets.
                <span className="block text-[#173b5e]">Verify Every Entry.</span>
                Transact With Trust.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-slate-600">
                FinCore brings digital INR wallets, immutable double-entry accounting, Razorpay payment
                checkout, and operations risk monitoring together in one unified financial platform.
              </p>

              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:flex-wrap">
                <Link
                  href="/register"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0f2942] px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#173b5e]"
                >
                  Get Started
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50"
                >
                  Sign In to Portal
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-md">
                <div className="mb-5 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#0f2942]">Platform Overview</h2>
                    <p className="text-xs text-slate-500">Ledger &amp; payment readiness</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Active
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <p className="text-xs text-slate-500">Transfers</p>
                    <p className="mt-1 text-xl font-bold text-[#0f2942]">Atomic</p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <p className="text-xs text-slate-500">Ledger Balance</p>
                    <p className="mt-1 text-xl font-bold text-[#0f2942]">Double-Entry</p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <p className="text-xs text-slate-500">Settlement Currency</p>
                    <p className="mt-1 text-xl font-bold text-[#0f2942]">INR</p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <p className="text-xs text-slate-500">Access Model</p>
                    <p className="mt-1 text-xl font-bold text-[#0f2942]">5 Roles</p>
                  </div>
                </div>

                <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50 p-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                    <span className="text-[#0f2942]">Ledger Verification</span>
                    <span className="text-[#0f2942]">100%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full w-full rounded-full bg-[#0f2942]" />
                  </div>
                  <ul className="mt-3.5 space-y-2 text-xs text-slate-600">
                    <li className="flex items-center justify-between">
                      <span>Balanced Credit &amp; Debit Entries</span>
                      <span className="font-medium text-emerald-700">Verified</span>
                    </li>
                    <li className="flex items-center justify-between">
                      <span>Razorpay Test Checkout &amp; Webhooks</span>
                      <span className="font-medium text-[#0f2942]">Integrated</span>
                    </li>
                    <li className="flex items-center justify-between">
                      <span>Risk Scoring &amp; Audit Logging</span>
                      <span className="font-medium text-slate-500">Ready</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" aria-labelledby="features-heading" className="bg-slate-50 py-14 sm:py-16 scroll-mt-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="text-xs font-bold uppercase tracking-widest text-[#0f2942]">Our Features</p>
              <h2 id="features-heading" className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                Everything your finance workflow needs
              </h2>
              <p className="mt-2 text-sm text-slate-600 sm:text-base">
                Reliable building blocks engineered for strict ledger correctness, payment integrity, and auditing.
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div
                    key={feature.step}
                    className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-slate-300"
                  >
                    <div className="mb-4 inline-flex w-fit rounded-xl bg-slate-100 p-2.5 text-[#0f2942]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="text-xs font-bold tracking-wider text-[#0f2942]">{feature.step}</span>
                    <h3 className="mt-1.5 text-base font-semibold text-slate-950">{feature.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{feature.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How It Works Section */}
        <section
          id="how-it-works"
          aria-labelledby="how-heading"
          className="border-y border-slate-200 bg-white py-14 sm:py-16 scroll-mt-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="text-xs font-bold uppercase tracking-widest text-[#0f2942]">Simple Process</p>
              <h2 id="how-heading" className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                How FinCore works
              </h2>
              <p className="mt-2 text-sm text-slate-600 sm:text-base">
                Go from onboarding to reconciled statements and monitored operations in four clear steps.
              </p>
            </div>

            <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step) => (
                <div key={step.num} className="flex flex-col items-center text-center">
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0f2942] text-sm font-bold text-white shadow-sm">
                    {step.num}
                  </div>
                  <h3 className="text-base font-semibold text-slate-950">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Portals & CTA Section */}
        <section id="portals" aria-labelledby="portals-heading" className="bg-slate-50 py-14 sm:py-16 scroll-mt-16">
          <div className="mx-auto max-w-6xl space-y-10 px-4 sm:px-6 lg:px-8">
            <div className="grid gap-5 md:grid-cols-2">
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div>
                  <h2 id="portals-heading" className="text-lg font-semibold text-[#0f2942]">
                    Customer Portal
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Manage your INR wallet balance, add funds via Razorpay Test Checkout, send transfers to
                    beneficiaries, export ledger statements, and configure MFA security.
                  </p>
                </div>
                <Link
                  href="/customer"
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0f2942] hover:underline"
                >
                  Open Customer Dashboard
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div>
                  <h2 className="text-lg font-semibold text-[#0f2942]">Operations Portal</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Authorized staff workspace for transaction monitoring, refunds and reversals, risk alert
                    triage, dispute workflows, and full double-entry reconciliation.
                  </p>
                </div>
                <Link
                  href="/operations"
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0f2942] hover:underline"
                >
                  Open Operations Console
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>

            <div className="rounded-2xl bg-[#0f2942] px-6 py-10 text-center text-white shadow-md sm:px-10 sm:py-12">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                Ready to manage wallets &amp; ledger operations?
              </h2>
              <p className="mx-auto mt-2.5 max-w-xl text-sm text-slate-200 sm:text-base">
                Create your wallet account or sign in to access customer transfers, statements, and staff reconciliation.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#0f2942] shadow-sm transition hover:bg-slate-100"
                >
                  Get Started
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center rounded-lg border border-white/30 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  Sign In
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-4 px-4 py-6 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5 text-[#0f2942]">
            <div className="rounded-lg bg-[#0f2942] p-1.5 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-bold">FinCore</p>
              <p className="text-xs text-slate-500">Digital Wallet, Double-Entry Ledger &amp; Payment Platform</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-600 sm:text-sm">
            <a href="#features" className="hover:text-[#0f2942]">Features</a>
            <a href="#how-it-works" className="hover:text-[#0f2942]">How it works</a>
            <a href="#portals" className="hover:text-[#0f2942]">Portals</a>
            <Link href="/status" className="hover:text-[#0f2942]">System Status</Link>
            <Link href="/login" className="hover:text-[#0f2942]">Sign In</Link>
            <Link href="/register" className="hover:text-[#0f2942]">Create Account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
