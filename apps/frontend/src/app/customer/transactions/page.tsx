"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Search, X } from "lucide-react";
import { TransactionStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/api";
import { formatInrFromPaise } from "@/lib/money";
import type { TransactionItem } from "@/app/customer/page";

interface TransactionsResponse {
  transactions: TransactionItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface TransactionDetailResponse {
  transaction: TransactionItem & {
    sourceWalletCode: string | null;
    destinationWalletCode: string;
    ledgerEntries: Array<{
      entryType: string;
      amountPaise: string;
      accountType: string;
    }>;
  };
}

export default function TransactionHistoryPage() {
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [direction, setDirection] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: "10",
  });
  if (search.trim()) queryParams.set("search", search.trim());
  if (status) queryParams.set("status", status);
  if (direction) queryParams.set("direction", direction);
  if (fromDate) queryParams.set("fromDate", fromDate);
  if (toDate) queryParams.set("toDate", toDate);

  const txQuery = useQuery({
    queryKey: ["transactions", "history", search, status, direction, fromDate, toDate, page],
    queryFn: () => apiRequest<TransactionsResponse>(`/api/v1/transactions?${queryParams.toString()}`),
  });

  const detailQuery = useQuery({
    queryKey: ["transaction-detail", selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiRequest<TransactionDetailResponse>(`/api/v1/transactions/${selectedId}`).then(
        (r) => r.transaction
      ),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Transaction History</h1>
        <p className="text-sm text-slate-600">
          Search and filter your simulated INR transfers and opening allocations.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Filters</CardTitle>
          <CardDescription>Filter by reference, status, direction, or date range</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              aria-label="Search reference or description"
              placeholder="Reference or note..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
          >
            <option value="">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
          </select>

          <select
            aria-label="Filter by direction"
            value={direction}
            onChange={(e) => {
              setDirection(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
          >
            <option value="">All Directions</option>
            <option value="incoming">Incoming</option>
            <option value="outgoing">Outgoing</option>
          </select>

          <Input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
          />

          <Input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
          />
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-6">
          {txQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading transactions...</p>
          ) : txQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              Unable to load transactions.
            </p>
          ) : !txQuery.data || txQuery.data.transactions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No transactions matched your filters.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Date &amp; Time</th>
                      <th className="py-2.5 pr-4">Description</th>
                      <th className="py-2.5 pr-4">Counterparty</th>
                      <th className="py-2.5 pr-4">Direction</th>
                      <th className="py-2.5 pr-4">Amount</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {txQuery.data.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">{tx.reference}</td>
                        <td className="py-3 pr-4 whitespace-nowrap text-xs text-slate-600">
                          {new Date(tx.createdAt).toLocaleString("en-IN")}
                        </td>
                        <td className="py-3 pr-4 text-slate-700">{tx.description ?? "—"}</td>
                        <td className="py-3 pr-4 text-slate-900">
                          {tx.counterpartyName}
                          {tx.counterpartyWalletCode && (
                            <span className="ml-1 text-xs text-slate-500">({tx.counterpartyWalletCode})</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 capitalize text-slate-600">{tx.direction}</td>
                        <td
                          className={`py-3 pr-4 font-medium whitespace-nowrap ${
                            tx.status === "failed"
                              ? "text-rose-700"
                              : tx.direction === "incoming"
                                ? "text-emerald-700"
                                : "text-slate-900"
                          }`}
                        >
                          {tx.direction === "incoming" ? "+" : "-"}
                          {formatInrFromPaise(tx.amountPaise)}
                        </td>
                        <td className="py-3 pr-4">
                          <TransactionStatusBadge status={tx.status} />
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedId(tx.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 text-sm text-slate-600">
                <span>
                  Page {txQuery.data.pagination.page} of {txQuery.data.pagination.totalPages} (
                  {txQuery.data.pagination.total} total)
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
                    disabled={page >= txQuery.data.pagination.totalPages}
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

      {selectedId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Transaction details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-[#0f2942]">Transaction Details</h2>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close transaction details"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {detailQuery.isLoading ? (
              <p className="py-6 text-sm text-slate-500">Loading details...</p>
            ) : detailQuery.isError || !detailQuery.data ? (
              <p className="py-6 text-sm text-rose-700">Failed to load transaction details.</p>
            ) : (
              <div className="mt-4 space-y-4 text-sm">
                <dl className="space-y-2">
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Reference</dt>
                    <dd className="font-mono text-xs">{detailQuery.data.reference}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Status</dt>
                    <dd>
                      <TransactionStatusBadge status={detailQuery.data.status} />
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Amount (Simulated INR)</dt>
                    <dd className="font-semibold text-[#0f2942]">
                      {formatInrFromPaise(detailQuery.data.amountPaise)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Source Wallet</dt>
                    <dd>{detailQuery.data.sourceWalletCode ?? "SYSTEM_SIMULATED_FUNDING"}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Destination Wallet</dt>
                    <dd>{detailQuery.data.destinationWalletCode}</dd>
                  </div>
                  {detailQuery.data.failureReason && (
                    <div className="flex justify-between text-rose-700">
                      <dt>Failure Reason</dt>
                      <dd>{detailQuery.data.failureReason}</dd>
                    </div>
                  )}
                </dl>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold uppercase text-slate-600">
                    Double-Entry Ledger Postings ({detailQuery.data.ledgerEntries.length})
                  </p>
                  {detailQuery.data.ledgerEntries.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">No ledger postings (non-settled transaction).</p>
                  ) : (
                    <ul className="mt-2 space-y-1 text-xs">
                      {detailQuery.data.ledgerEntries.map((entry, index) => (
                        <li key={index} className="flex justify-between">
                          <span className="uppercase">{entry.entryType} ({entry.accountType})</span>
                          <span className="font-mono">{formatInrFromPaise(entry.amountPaise)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
