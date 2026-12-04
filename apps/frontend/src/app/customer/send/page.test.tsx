import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import SendMoneyPage from "@/app/customer/send/page";

describe("SendMoneyPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reviews and submits a simulated transfer and shows transaction reference", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/wallets/me")) {
        return new Response(
          JSON.stringify({
            wallet: {
              id: "w1",
              walletCode: "FCW-100001",
              currency: "INR",
              status: "active",
              balancePaise: "2250000",
              incomingTotalPaise: "2500000",
              outgoingTotalPaise: "250000",
              completedTransactionsCount: 2,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/beneficiaries")) {
        return new Response(
          JSON.stringify({
            beneficiaries: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                nickname: "Priya Nair",
                recipientWalletId: "w2",
                walletCode: "FCW-100002",
                walletStatus: "active",
                recipientName: "Priya Nair",
                createdAt: "2026-12-03T10:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/transfers") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            idempotentReplay: false,
            transaction: {
              id: "t-new",
              reference: "TXN-TEST-9999",
              status: "completed",
              amountPaise: "50000",
              currency: "INR",
              description: "Demo transfer",
              sourceWalletCode: "FCW-100001",
              destinationWalletCode: "FCW-100002",
              createdAt: "2026-12-03T12:00:00.000Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <Providers>
        <SendMoneyPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Recipient Beneficiary")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Recipient Beneficiary"), {
      target: { value: "11111111-1111-4111-8111-111111111111" },
    });
    fireEvent.change(screen.getByLabelText("Amount (INR — Simulated)"), {
      target: { value: "500.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review Transfer" }));

    await waitFor(() => {
      expect(screen.getByText("Review & Confirm Transfer")).toBeInTheDocument();
      expect(screen.getByText("₹500.00")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Confirm & Send/i }));

    await waitFor(() => {
      expect(screen.getByText("Simulated Transfer Completed")).toBeInTheDocument();
      expect(screen.getByText("TXN-TEST-9999")).toBeInTheDocument();
    });
  });

  it("blocks transfer exceeding available balance due to hold and displays held-balance notice", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/wallets/me")) {
        return new Response(
          JSON.stringify({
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
      if (url.includes("/api/v1/beneficiaries")) {
        return new Response(
          JSON.stringify({
            beneficiaries: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                nickname: "Priya Nair",
                recipientWalletId: "w2",
                walletCode: "FCW-100002",
                walletStatus: "active",
                recipientName: "Priya Nair",
                createdAt: "2026-12-03T10:00:00.000Z",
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
        <SendMoneyPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("₹700.00")).toBeInTheDocument();
    });
    expect(screen.getByText("₹1,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹300.00")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Recipient Beneficiary"), {
      target: { value: "11111111-1111-4111-8111-111111111111" },
    });
    fireEvent.change(screen.getByLabelText("Amount (INR — Simulated)"), {
      target: { value: "1000.00" },
    });

    await waitFor(() => {
      expect(
        screen.getByText(
          /Your total balance is ₹1,000.00, but ₹300.00 is temporarily on hold. Your available balance is ₹700.00./i
        )
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Review Transfer" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Amount (INR — Simulated)"), {
      target: { value: "700.00" },
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Review Transfer" })).toBeEnabled();
    });
  });
});
