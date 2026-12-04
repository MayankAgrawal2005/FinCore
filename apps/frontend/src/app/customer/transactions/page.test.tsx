import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import TransactionHistoryPage from "@/app/customer/transactions/page";

describe("TransactionHistoryPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders completed, pending, and failed transaction statuses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          transactions: [
            {
              id: "1",
              reference: "TXN-1",
              transactionType: "transfer",
              status: "completed",
              amountPaise: "10000",
              currency: "INR",
              description: "Completed item",
              failureReason: null,
              direction: "outgoing",
              counterpartyName: "Priya Nair",
              counterpartyWalletCode: "FCW-100002",
              createdAt: "2026-12-03T10:00:00.000Z",
            },
            {
              id: "2",
              reference: "TXN-2",
              transactionType: "transfer",
              status: "pending",
              amountPaise: "20000",
              currency: "INR",
              description: "Pending item",
              failureReason: null,
              direction: "outgoing",
              counterpartyName: "Priya Nair",
              counterpartyWalletCode: "FCW-100002",
              createdAt: "2026-12-03T10:01:00.000Z",
            },
            {
              id: "3",
              reference: "TXN-3",
              transactionType: "transfer",
              status: "failed",
              amountPaise: "30000",
              currency: "INR",
              description: "Failed item",
              failureReason: "Insufficient funds",
              direction: "outgoing",
              counterpartyName: "Priya Nair",
              counterpartyWalletCode: "FCW-100002",
              createdAt: "2026-12-03T10:02:00.000Z",
            },
          ],
          pagination: { page: 1, limit: 10, total: 3, totalPages: 1 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <Providers>
        <TransactionHistoryPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("Completed")).toBeInTheDocument();
      expect(screen.getByText("Pending")).toBeInTheDocument();
      expect(screen.getByText("Failed")).toBeInTheDocument();
    });
  });
});
