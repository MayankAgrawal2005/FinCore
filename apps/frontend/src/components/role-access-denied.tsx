"use client";

import Link from "next/link";
import { ShieldAlert } from "lucide-react";

interface RoleAccessDeniedProps {
  title?: string;
  message: string;
  roleLabel?: string;
}

export function RoleAccessDenied({
  title = "Access Restricted for Your Role",
  message,
  roleLabel,
}: RoleAccessDeniedProps) {
  return (
    <div
      role="alert"
      className="mx-auto max-w-xl rounded-xl border border-amber-200 bg-white p-6 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-amber-50 p-2 text-amber-700">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-600">{message}</p>
          {roleLabel ? (
            <p className="text-xs text-slate-500">
              Current role: <span className="font-medium text-slate-800">{roleLabel}</span>
            </p>
          ) : null}
          <div className="pt-2">
            <Link
              href="/operations"
              className="inline-flex items-center rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-medium text-white hover:bg-[#173b5e]"
            >
              Return to Role Overview
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
