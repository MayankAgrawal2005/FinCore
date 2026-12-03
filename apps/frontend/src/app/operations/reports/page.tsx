"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

interface FinancialReport {
  totalVolumePaise: string;
  incomingFundingVolumePaise: string;
  outgoingTransferVolumePaise: string;
  completedCount: number;
  failedCount: number;
  dailyActivity: Array<{
    date: string;
    transactionCount: number;
    completedCount: number;
    failedCount: number;
    volumePaise: string;
  }>;
}

export default function OperationsReportsPage() {
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");

  const params = new URLSearchParams();
  if (fromDate) params.set("fromDate", fromDate);
  if (toDate) params.set("toDate", toDate);
  const qs = params.toString() ? `?${params.toString()}` : "";

  const reportQuery = useQuery({
    queryKey: ["ops-reports", fromDate, toDate],
    queryFn: () =>
      apiRequest<{ report: FinancialReport }>(`/api/v1/operations/reports${qs}`).then(
        (r) => r.report
      ),
  });

  const maxDailyVolume = React.useMemo(() => {
    const rows = reportQuery.data?.dailyActivity ?? [];
    let max = BigInt(1);
    for (const row of rows) {
      const vol = BigInt(row.volumePaise || "0");
      if (vol > max) max = vol;
    }
    return max;
  }, [reportQuery.data]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Financial Reports</h1>
        <p className="text-sm text-slate-600">
          Database-derived simulated transaction volume and daily activity summaries.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Date Range Filter</CardTitle>
          <CardDescription>Filter aggregates by UTC transaction date</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="reportFrom">From Date</Label>
            <Input
              id="reportFrom"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reportTo">To Date</Label>
            <Input
              id="reportTo"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          {(fromDate || toDate) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFromDate("");
                setToDate("");
              }}
            >
              Clear Dates
            </Button>
          )}
        </CardContent>
      </Card>

      {reportQuery.isLoading ? (
        <p className="py-8 text-sm text-slate-500">Generating report...</p>
      ) : reportQuery.isError || !reportQuery.data ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Unable to load financial report.
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="border-slate-200">
              <CardHeader className="pb-2">
                <CardDescription>Total Volume (Completed)</CardDescription>
                <CardTitle className="text-xl font-bold text-[#0f2942]">
                  {formatInrFromPaise(reportQuery.data.totalVolumePaise)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card className="border-slate-200">
              <CardHeader className="pb-2">
                <CardDescription>Seeded Funding Volume</CardDescription>
                <CardTitle className="text-xl font-bold text-emerald-700">
                  {formatInrFromPaise(reportQuery.data.incomingFundingVolumePaise)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card className="border-slate-200">
              <CardHeader className="pb-2">
                <CardDescription>Customer Transfer Volume</CardDescription>
                <CardTitle className="text-xl font-bold text-slate-900">
                  {formatInrFromPaise(reportQuery.data.outgoingTransferVolumePaise)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card className="border-slate-200">
              <CardHeader className="pb-2">
                <CardDescription>Completed / Failed Count</CardDescription>
                <CardTitle className="text-xl font-bold text-slate-900">
                  <span className="text-emerald-700">{reportQuery.data.completedCount}</span> /{" "}
                  <span className="text-rose-700">{reportQuery.data.failedCount}</span>
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card className="border-slate-200">
            <CardHeader>
              <CardTitle className="text-base text-[#0f2942]">Daily Transaction Activity</CardTitle>
              <CardDescription>Aggregated by UTC calendar day</CardDescription>
            </CardHeader>
            <CardContent>
              {reportQuery.data.dailyActivity.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No transactions found for the selected date range.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2.5 pr-4">Date (UTC)</th>
                        <th className="py-2.5 pr-4">Total</th>
                        <th className="py-2.5 pr-4">Completed</th>
                        <th className="py-2.5 pr-4">Failed</th>
                        <th className="py-2.5 pr-4">Volume</th>
                        <th className="py-2.5 w-48">Relative Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportQuery.data.dailyActivity.map((row) => {
                        const pct = Number((BigInt(row.volumePaise || "0") * BigInt(100)) / maxDailyVolume);
                        return (
                          <tr key={row.date}>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-700">{row.date}</td>
                            <td className="py-3 pr-4 text-slate-900">{row.transactionCount}</td>
                            <td className="py-3 pr-4 text-emerald-700">{row.completedCount}</td>
                            <td className="py-3 pr-4 text-rose-700">{row.failedCount}</td>
                            <td className="py-3 pr-4 font-medium text-[#0f2942]">
                              {formatInrFromPaise(row.volumePaise)}
                            </td>
                            <td className="py-3">
                              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-[#0f2942]"
                                  style={{ width: `${Math.max(4, pct)}%` }}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
