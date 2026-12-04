import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomerWalletPage from "@/app/customer/wallet/page";
import { Providers } from "@/components/providers";

describe("CustomerWalletPage Held Balance & Funds on Hold", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Total, Available, and Held balances plus read-only Funds on Hold records", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/wallets/me")) {
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            wallet: {
              id: "w1",
              walletCode: "FCW-100001",
              currency: "INR",
              status: "active",
              balancePaise: "100000",
              heldBalancePaise: "30000",
              availableBalancePaise: "70000",
              incomingTotalPaise: "100000",
              outgoingTotalPaise: "0",
              completedTransactionsCount: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/holds")) {
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            holds: [
              {
                id: "h-1",
                holdReference: "HLD-TEST-300",
                amountPaise: "30000",
                currency: "INR",
                status: "active",
                reason: "Compliance escrow review",
                expiresAt: null,
                capturedAt: null,
                releasedAt: null,
                expiredAt: null,
                createdAt: "2026-12-04T12:00:00.000Z",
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
        <CustomerWalletPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("₹700.00")).toBeInTheDocument();
    });
    expect(screen.getAllByText("₹1,000.00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("₹300.00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Funds on Hold")).toBeInTheDocument();
    expect(screen.getByText("HLD-TEST-300")).toBeInTheDocument();
    expect(screen.getByText("Compliance escrow review")).toBeInTheDocument();
    expect(
      screen.getByText(/Funds on hold are temporarily unavailable for transfers. Contact support if you have questions./i)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Release|Capture|Expire/i })).not.toBeInTheDocument();
  });
});
