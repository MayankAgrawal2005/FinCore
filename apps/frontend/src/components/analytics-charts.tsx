"use client";

import { formatInrFromPaise } from "@/lib/money";

export interface DailyReportRow {
  date: string;
  transactionCount: number;
  completedCount: number;
  pendingCount?: number;
  failedCount: number;
  volumePaise: string;
  fundingPaise?: string;
  transferPaise?: string;
}

export function DailyVolumeChart({ rows }: { rows: DailyReportRow[] }) {
  const ordered = [...rows].slice(0, 14).reverse();

  if (ordered.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-slate-500">
        No daily volume data available for the selected range.
      </p>
    );
  }

  const maxVolume = ordered.reduce((max, row) => {
    const val = Number(BigInt(row.volumePaise) / 100n);
    return val > max ? val : max;
  }, 1);

  return (
    <div className="space-y-3" role="img" aria-label="Daily completed transaction volume chart">
      <div className="overflow-x-auto pb-2">
        <svg viewBox="0 0 640 210" className="h-52 w-full min-w-[460px]">
          <line x1="36" y1="170" x2="624" y2="170" stroke="#cbd5e1" strokeWidth="1" />
          <line x1="36" y1="20" x2="36" y2="170" stroke="#cbd5e1" strokeWidth="1" />
          {ordered.map((row, idx) => {
            const rupees = Number(BigInt(row.volumePaise) / 100n);
            const barHeight = Math.max(4, Math.round((rupees / maxVolume) * 135));
            const step = 580 / Math.max(ordered.length, 1);
            const barWidth = Math.min(28, Math.max(12, Math.floor(step * 0.58)));
            const x = 44 + idx * step + (step - barWidth) / 2;
            const y = 170 - barHeight;
            return (
              <g key={row.date}>
                <title>
                  {row.date}: {formatInrFromPaise(row.volumePaise)} ({row.transactionCount} tx)
                </title>
                <rect x={x} y={y} width={barWidth} height={barHeight} rx="4" fill="#0f2942" />
                <text
                  x={x + barWidth / 2}
                  y={186}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="#64748b"
                >
                  {row.date.slice(5)}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={Math.max(14, y - 5)}
                  textAnchor="middle"
                  fontSize="9"
                  fill="#334155"
                >
                  {row.transactionCount}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>Numbers above bars show total transactions on each UTC day.</span>
        <span>Peak displayed day: ₹{maxVolume.toLocaleString("en-IN")}</span>
      </div>
    </div>
  );
}

export function StatusDistributionChart({
  completedCount,
  pendingCount,
  failedCount,
}: {
  completedCount: number;
  pendingCount: number;
  failedCount: number;
}) {
  const total = completedCount + pendingCount + failedCount;
  const items = [
    { label: "Completed", count: completedCount, color: "bg-emerald-600", text: "text-emerald-700" },
    { label: "Pending", count: pendingCount, color: "bg-amber-500", text: "text-amber-700" },
    { label: "Failed", count: failedCount, color: "bg-rose-600", text: "text-rose-700" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
        {total > 0 ? (
          items.map((item) =>
            item.count > 0 ? (
              <div
                key={item.label}
                style={{ width: `${Math.round((item.count / total) * 1000) / 10}%` }}
                className={item.color}
                title={`${item.label}: ${item.count}`}
              />
            ) : null
          )
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {items.map((item) => {
          const pct = total > 0 ? Math.round((item.count / total) * 1000) / 10 : 0;
          return (
            <div key={item.label} className="rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{item.label}</span>
                <span className={`font-semibold ${item.text}`}>{pct}%</span>
              </div>
              <p className="mt-1 text-lg font-semibold text-slate-900">{item.count}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FlowBreakdownBars({
  fundingPaise,
  transferPaise,
  refundedPaise,
  reversedPaise,
}: {
  fundingPaise: string;
  transferPaise: string;
  refundedPaise: string;
  reversedPaise: string;
}) {
  const entries = [
    { label: "Incoming Funding", paise: fundingPaise, bar: "bg-[#0f2942]" },
    { label: "Outgoing Transfers", paise: transferPaise, bar: "bg-sky-600" },
    { label: "Completed Refunds", paise: refundedPaise, bar: "bg-amber-500" },
    { label: "Completed Reversals", paise: reversedPaise, bar: "bg-rose-500" },
  ];

  const maxBig = entries.reduce((m, e) => {
    const val = BigInt(e.paise);
    return val > m ? val : m;
  }, 1n);

  return (
    <div className="space-y-3">
      {entries.map((entry) => {
        const val = BigInt(entry.paise);
        const pct = val > 0n ? Number((val * 100n) / maxBig) : 0;
        return (
          <div key={entry.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">{entry.label}</span>
              <span className="font-semibold text-slate-900">{formatInrFromPaise(entry.paise)}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full ${entry.bar}`}
                style={{ width: `${Math.max(val > 0n ? 3 : 0, pct)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
