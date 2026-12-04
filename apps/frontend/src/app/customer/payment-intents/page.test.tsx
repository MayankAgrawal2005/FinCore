import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import CustomerPaymentIntentsPage from "@/app/customer/payment-intents/page";

describe("CustomerPaymentIntentsPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("displays provider pending notice, creates a payment intent, and cancels a pending intent", async () => {
    const intents = [
      {
        id: "pi-existing-1",
        reference: "PI-DEMO-0001",
        walletId: "w-1",
        walletCode: "FCW-100001",
        amountPaise: "50000",
        currency: "INR",
        status: "pending",
        provider: "simulated_pending",
        providerReference: null,
        createdAt: "2026-12-03T10:00:00.000Z",
        updatedAt: "2026-12-03T10:00:00.000Z",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/payment-intents") && init?.method === "POST") {
        const created = {
          id: "pi-new-2",
          reference: "PI-DEMO-0002",
          walletId: "w-1",
          walletCode: "FCW-100001",
          amountPaise: "75000",
          currency: "INR",
          status: "pending",
          provider: "simulated_pending",
          providerReference: null,
          createdAt: "2026-12-03T11:00:00.000Z",
          updatedAt: "2026-12-03T11:00:00.000Z",
        };
        intents.unshift(created);
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            providerIntegrationPending: true,
            paymentIntent: created,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/payment-intents/pi-existing-1/cancel") && init?.method === "POST") {
        intents[intents.length - 1].status = "cancelled";
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            paymentIntent: intents[intents.length - 1],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/payment-intents")) {
        return new Response(
          JSON.stringify({
            simulatedPlatform: true,
            providerIntegrationPending: true,
            paymentIntents: [...intents],
            pagination: { page: 1, limit: 10, total: intents.length, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <Providers>
        <CustomerPaymentIntentsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("Provider Integration Pending (Assessment 08)")).toBeInTheDocument();
      expect(screen.getByText("PI-DEMO-0001")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Amount (Simulated INR)"), {
      target: { value: "750.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Payment Intent" }));

    await waitFor(() => {
      expect(screen.getAllByText("PI-DEMO-0002").length).toBeGreaterThanOrEqual(1);
    });

    const cancelButtons = screen.getAllByRole("button", { name: /Cancel Intent/i });
    fireEvent.click(cancelButtons[cancelButtons.length - 1]);

    await waitFor(() => {
      expect(screen.getByText("cancelled")).toBeInTheDocument();
    });
  });
});
