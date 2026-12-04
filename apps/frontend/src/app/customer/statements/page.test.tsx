import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import CustomerStatementsPage from "@/app/customer/statements/page";

describe("CustomerStatementsPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders statement summary, running balance entries, and validates invalid date range", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/statements")) {
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            statement: {
              walletId: "w-1",
              walletCode: "FCW-100001",
              currency: "INR",
              fromDate: null,
              toDate: null,
              openingBalancePaise: "0",
              closingBalancePaise: "200000",
              totalCreditsPaise: "250000",
              totalDebitsPaise: "50000",
              currentAccountBalancePaise: "200000",
            },
            entries: [
              {
                ledgerEntryId: "le-1",
                transactionId: "tx-1",
                transactionReference: "TXN-SEED-001",
                transactionType: "funding",
                description: "Opening funding",
                entryType: "credit",
                debitPaise: "0",
                creditPaise: "250000",
                runningBalancePaise: "250000",
                createdAt: "2026-12-03T10:00:00.000Z",
              },
              {
                ledgerEntryId: "le-2",
                transactionId: "tx-2",
                transactionReference: "TXN-XFER-002",
                transactionType: "transfer",
                description: "Utilities",
                entryType: "debit",
                debitPaise: "50000",
                creditPaise: "0",
                runningBalancePaise: "200000",
                createdAt: "2026-12-03T11:00:00.000Z",
              },
            ],
            pagination: { page: 1, limit: 15, total: 2, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <Providers>
        <CustomerStatementsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("TXN-SEED-001")).toBeInTheDocument();
      expect(screen.getByText("TXN-XFER-002")).toBeInTheDocument();
      expect(screen.getByText("+₹2,500.00")).toBeInTheDocument();
      expect(screen.getByText("-₹500.00")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("From Date"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("To Date"), { target: { value: "2026-12-01" } });

    await waitFor(() => {
      expect(screen.getByText("From Date must be on or before To Date.")).toBeInTheDocument();
    });
  });
});
