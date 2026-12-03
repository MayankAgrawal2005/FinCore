import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ServiceStatus } from "@/components/service-status";

export default function StatusPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0f2942] hover:underline">
          <ArrowLeft className="h-4 w-4" />
          Back to FinCore Home
        </Link>
      </div>
      <ServiceStatus />
    </main>
  );
}
