import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import CustomerOverviewPage from "@/app/customer/page";

describe("CustomerOverviewPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders wallet balances and recent transactions from API responses", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            user: { userId: "u1", email: "aarav@fincore.demo", role: "customer", fullName: "Aarav Sharma" },
            csrfToken: "csrf-123",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/wallets/me")) {
        return new Response(
          JSON.stringify({
            wallet: {
              id: "w1",
              walletCode: "FCW-100001",
              currency: "INR",
              status: "active",
              balancePaise: "2250000",
              heldBalancePaise: "30000",
              availableBalancePaise: "2220000",
              incomingTotalPaise: "2500000",
              outgoingTotalPaise: "250000",
              completedTransactionsCount: 2,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/transactions")) {
        return new Response(
          JSON.stringify({
            transactions: [
              {
                id: "t1",
                reference: "TXN-SEED-XFER-0001",
                transactionType: "transfer",
                status: "completed",
                amountPaise: "250000",
                currency: "INR",
                description: "Simulated split",
                failureReason: null,
                direction: "outgoing",
                counterpartyName: "Priya Nair",
                counterpartyWalletCode: "FCW-100002",
                createdAt: "2026-12-03T12:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <Providers>
        <CustomerOverviewPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Aarav Sharma/i)).toBeInTheDocument();
      expect(screen.getAllByText("₹22,200.00").length).toBeGreaterThan(0);
      expect(screen.getByText("₹22,500.00")).toBeInTheDocument();
      expect(screen.getAllByText("₹300.00").length).toBeGreaterThan(0);
      expect(screen.getByText("TXN-SEED-XFER-0001")).toBeInTheDocument();
      expect(screen.getByText("Completed")).toBeInTheDocument();
    });
  });

  it("displays an error banner when wallet API fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network failure"));

    render(
      <Providers>
        <CustomerOverviewPage />
      </Providers>
    );

    await waitFor(
      () => {
        expect(screen.getByText(/Failed to load wallet summary/i)).toBeInTheDocument();
      },
      { timeout: 3000 }
    );
  });
});
