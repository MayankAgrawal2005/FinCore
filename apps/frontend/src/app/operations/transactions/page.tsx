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

interface OpsTransaction {
  id: string;
  reference: string;
  transactionType: string;
  status: string;
  amountPaise: string;
  currency: string;
  description: string | null;
  failureReason: string | null;
  sender: { walletCode: string; name: string };
  receiver: { walletCode: string; name: string };
  createdAt: string;
}

interface OpsTransactionsResponse {
  transactions: OpsTransaction[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export default function OperationsTransactionsPage() {
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [selectedTx, setSelectedTx] = React.useState<OpsTransaction | null>(null);

  const params = new URLSearchParams({ page: String(page), limit: "15" });
  if (search.trim()) params.set("search", search.trim());
  if (status) params.set("status", status);

  const txQuery = useQuery({
    queryKey: ["ops-transactions", search, status, page],
    queryFn: () => apiRequest<OpsTransactionsResponse>(`/api/v1/operations/transactions?${params.toString()}`),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">Transaction Monitoring</h1>
        <p className="text-sm text-slate-600">
          Inspect platform simulated transactions with data-minimized sender and receiver summaries.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base text-[#0f2942]">Search &amp; Filter</CardTitle>
          <CardDescription>Search by transaction reference or filter by status</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              aria-label="Search transaction reference"
              placeholder="Search TXN reference..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <select
            aria-label="Filter status"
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
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-6">
          {txQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Loading monitored transactions...</p>
          ) : txQuery.isError ? (
            <p role="alert" className="py-8 text-center text-sm text-rose-700">
              Unable to load transactions.
            </p>
          ) : !txQuery.data || txQuery.data.transactions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No transactions found.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Sender</th>
                      <th className="py-2.5 pr-4">Receiver</th>
                      <th className="py-2.5 pr-4">Amount</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {txQuery.data.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">{tx.reference}</td>
                        <td className="py-3 pr-4 text-xs text-slate-700">
                          {tx.sender.name} ({tx.sender.walletCode})
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-700">
                          {tx.receiver.name} ({tx.receiver.walletCode})
                        </td>
                        <td className="py-3 pr-4 font-medium text-slate-900">
                          {formatInrFromPaise(tx.amountPaise)}
                        </td>
                        <td className="py-3 pr-4">
                          <TransactionStatusBadge status={tx.status} />
                        </td>
                        <td className="py-3 text-right">
                          <Button type="button" variant="outline" size="sm" onClick={() => setSelectedTx(tx)}>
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

      {selectedTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Monitored transaction details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-[#0f2942]">Monitored Transaction</h2>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                aria-label="Close modal"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Reference</dt>
                <dd className="font-mono text-xs">{selectedTx.reference}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Type</dt>
                <dd className="capitalize">{selectedTx.transactionType}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <TransactionStatusBadge status={selectedTx.status} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Amount (Simulated INR)</dt>
                <dd className="font-semibold text-[#0f2942]">{formatInrFromPaise(selectedTx.amountPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Sender (Minimized)</dt>
                <dd>
                  {selectedTx.sender.name} ({selectedTx.sender.walletCode})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Receiver (Minimized)</dt>
                <dd>
                  {selectedTx.receiver.name} ({selectedTx.receiver.walletCode})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Description</dt>
                <dd>{selectedTx.description ?? "—"}</dd>
              </div>
              {selectedTx.failureReason && (
                <div className="flex justify-between text-rose-700">
                  <dt>Failure Reason</dt>
                  <dd>{selectedTx.failureReason}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-slate-500">Created At</dt>
                <dd>{new Date(selectedTx.createdAt).toLocaleString("en-IN")}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
