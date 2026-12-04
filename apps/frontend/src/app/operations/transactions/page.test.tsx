import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import OperationsTransactionsPage from "@/app/operations/transactions/page";

function mockOperationsEndpoints(role: "finance_admin" | "operations_analyst") {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/v1/auth/me")) {
      return new Response(
        JSON.stringify({
          user: {
            userId: "u-staff",
            email: `${role}@fincore.demo`,
            role,
            fullName: role === "finance_admin" ? "Meera Finance" : "Rohan Analyst",
          },
          csrfToken: "csrf-123",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/transactions")) {
      return new Response(
        JSON.stringify({
          transactions: [
            {
              id: "tx-111",
              reference: "TXN-OPS-1001",
              transactionType: "transfer",
              status: "completed",
              amountPaise: "50000",
              currency: "INR",
              description: "Sample transfer",
              failureReason: null,
              refundedPaise: "0",
              isReversed: false,
              sender: { walletCode: "FCW-100001", name: "Aarav Sharma" },
              receiver: { walletCode: "FCW-100002", name: "Priya Nair" },
              createdAt: "2026-12-03T10:00:00.000Z",
            },
          ],
          pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.endsWith("/api/v1/refunds") && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          idempotentReplay: false,
          refund: {
            id: "ref-1",
            refundReference: "REF-1001",
            amountPaise: "25000",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("{}", { status: 404 });
  });
}

describe("OperationsTransactionsPage Finance Admin Controls", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hides refund and reverse buttons for operations_analyst", async () => {
    mockOperationsEndpoints("operations_analyst");

    render(
      <Providers>
        <OperationsTransactionsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("TXN-OPS-1001")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: "Refund" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument();
  });

  it("shows refund and reverse confirmation dialogs for finance_admin and submits refund", async () => {
    mockOperationsEndpoints("finance_admin");

    render(
      <Providers>
        <OperationsTransactionsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refund" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reverse" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Refund" }));
    expect(screen.getByText("Confirm Transaction Refund")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Refund Amount (Simulated INR)"), {
      target: { value: "250.00" },
    });
    fireEvent.change(screen.getByLabelText("Reason (min 5 characters)"), {
      target: { value: "Finance admin test refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Refund" }));

    await waitFor(() => {
      expect(screen.getByText(/Refund REF-1001 completed/i)).toBeInTheDocument();
    });
  });
});
