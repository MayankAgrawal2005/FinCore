"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_BASE_URL, ApiError, apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";

interface StatementEntry {
  ledgerEntryId: string;
  transactionId: string;
  transactionReference: string;
  transactionType: string;
  description: string | null;
  entryType: "debit" | "credit";
  debitPaise: string;
  creditPaise: string;
  runningBalancePaise: string;
  createdAt: string;
}

interface StatementResponse {
  simulatedPlatform: boolean;
  statement: {
    walletId: string;
    walletCode: string;
    currency: string;
    fromDate: string | null;
    toDate: string | null;
    openingBalancePaise: string;
    closingBalancePaise: string;
    totalCreditsPaise: string;
    totalDebitsPaise: string;
    currentAccountBalancePaise: string;
  };
  entries: StatementEntry[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export default function CustomerStatementsPage() {
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [exportError, setExportError] = React.useState<string | null>(null);
  const [isExporting, setIsExporting] = React.useState(false);

  const dateRangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: "15",
  });
  if (fromDate) queryParams.set("fromDate", fromDate);
  if (toDate) queryParams.set("toDate", toDate);

  const statementQuery = useQuery({
    queryKey: ["customer-statements", fromDate, toDate, page],
    enabled: !dateRangeInvalid,
    queryFn: () => apiRequest<StatementResponse>(`/api/v1/statements?${queryParams.toString()}`),
  });

  async function handleExportCsv() {
    if (dateRangeInvalid) return;
    setExportError(null);
    setIsExporting(true);
    try {
      const exportParams = new URLSearchParams();
      if (fromDate) exportParams.set("fromDate", fromDate);
      if (toDate) exportParams.set("toDate", toDate);
      const queryStr = exportParams.toString();
      const url = `${API_BASE_URL}/api/v1/statements/export${queryStr ? `?${queryStr}` : ""}`;

      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`Export failed (${response.status})`);
      }
      const csvText = await response.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `fincore-statement-${statementQuery.data?.statement.walletCode ?? "wallet"}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Unable to export CSV statement");
    } finally {
      setIsExporting(false);
    }
  }

  const summary = statementQuery.data?.statement;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Account Statements</h1>
          <p className="text-sm text-slate-600">
            Double-entry ledger statements in simulated INR with opening, closing, and running balances.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={dateRangeInvalid || isExporting || statementQuery.isLoading}
          onClick={() => void handleExportCsv()}
        >
          <Download className="h-4 w-4" />
          {isExporting ? "Exporting CSV..." : "Download CSV"}
        </Button>
      </div>

      {exportError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {exportError}
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Statement Period</CardTitle>
          <CardDescription>Filter ledger entries by date range (UTC calendar dates)</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="stmt-from-date">From Date</Label>
            <Input
              id="stmt-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="stmt-to-date">To Date</Label>
            <Input
              id="stmt-to-date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFromDate("");
                setToDate("");
                setPage(1);
              }}
            >
              Clear Dates
            </Button>
          </div>
          {dateRangeInvalid && (
            <p role="alert" className="text-xs font-medium text-rose-700 sm:col-span-3">
              From Date must be on or before To Date.
            </p>
          )}
        </CardContent>
      </Card>

      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="border-slate-200">
            <CardHeader className="pb-2">
              <CardDescription>Opening Balance (Simulated)</CardDescription>
              <CardTitle className="text-xl text-[#0f2942]">
                {formatInrFromPaise(summary.openingBalancePaise)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">Wallet {summary.walletCode}</CardContent>
          </Card>

          <Card className="border-slate-200">
            <CardHeader className="pb-2">
              <CardDescription>Total Credits</CardDescription>
              <CardTitle className="text-xl text-emerald-700">
                +{formatInrFromPaise(summary.totalCreditsPaise)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">{summary.currency} Simulated</CardContent>
          </Card>

          <Card className="border-slate-200">
            <CardHeader className="pb-2">
              <CardDescription>Total Debits</CardDescription>
              <CardTitle className="text-xl text-slate-900">
                -{formatInrFromPaise(summary.totalDebitsPaise)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">Ledger outflows</CardContent>
          </Card>

          <Card className="border-slate-200">
            <CardHeader className="pb-2">
              <CardDescription>Closing Balance (Simulated)</CardDescription>
              <CardTitle className="text-xl text-[#0f2942]">
                {formatInrFromPaise(summary.closingBalancePaise)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Current balance: {formatInrFromPaise(summary.currentAccountBalancePaise)}
            </CardContent>
          </Card>
        </div>
      )}

      <Card className="border-slate-200">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-[#0f2942]">
              <FileSpreadsheet className="h-4 w-4" />
              Ledger Statement Entries
            </CardTitle>
            <CardDescription>Chronological double-entry postings for your simulated wallet</CardDescription>
          </div>
          {summary && <Badge variant="outline">{summary.walletCode}</Badge>}
        </CardHeader>
        <CardContent>
          {dateRangeInvalid ? (
            <p className="py-8 text-center text-sm text-rose-700">Fix the date range above to load statements.</p>
          ) : statementQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading statement...</p>
          ) : statementQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              {statementQuery.error instanceof ApiError
                ? statementQuery.error.message
                : "Unable to load account statement."}
            </p>
          ) : !statementQuery.data || statementQuery.data.entries.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No ledger entries match the selected period.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Type</th>
                      <th className="py-2.5 pr-4">Description</th>
                      <th className="py-2.5 pr-4 text-right">Debit</th>
                      <th className="py-2.5 pr-4 text-right">Credit</th>
                      <th className="py-2.5 text-right">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statementQuery.data.entries.map((entry) => (
                      <tr key={entry.ledgerEntryId}>
                        <td className="py-3 pr-4 text-xs text-slate-600">
                          {new Date(entry.createdAt).toLocaleString("en-IN")}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-800">
                          {entry.transactionReference}
                        </td>
                        <td className="py-3 pr-4 capitalize text-slate-700">{entry.transactionType}</td>
                        <td className="py-3 pr-4 text-slate-600">{entry.description ?? "—"}</td>
                        <td className="py-3 pr-4 text-right font-medium text-slate-900">
                          {entry.debitPaise !== "0" ? formatInrFromPaise(entry.debitPaise) : "—"}
                        </td>
                        <td className="py-3 pr-4 text-right font-medium text-emerald-700">
                          {entry.creditPaise !== "0" ? formatInrFromPaise(entry.creditPaise) : "—"}
                        </td>
                        <td className="py-3 text-right font-semibold text-[#0f2942]">
                          {formatInrFromPaise(entry.runningBalancePaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 text-sm text-slate-600">
                <span>
                  Page {statementQuery.data.pagination.page} of {statementQuery.data.pagination.totalPages} (
                  {statementQuery.data.pagination.total} entries)
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page >= statementQuery.data.pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
