import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OperationsLayout from "@/app/operations/layout";
import OperationsOverviewPage from "@/app/operations/page";
import OperationsAdminPage from "@/app/operations/admin/page";
import OperationsDisputesPage from "@/app/operations/disputes/page";
import OperationsFinancePage from "@/app/operations/finance/page";
import OperationsReportsPage from "@/app/operations/reports/page";
import OperationsRiskAlertsPage from "@/app/operations/risk-alerts/page";
import { Providers } from "@/components/providers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/operations",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function mockRoleSession(role: string) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/v1/auth/me")) {
      return new Response(
        JSON.stringify({
          user: {
            userId: `u-${role}`,
            email: `${role}@fincore.demo`,
            role,
            fullName: `${role} user`,
          },
          csrfToken: "csrf-test",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/disputes")) {
      return new Response(
        JSON.stringify({
          disputes: [
            {
              id: "d-1",
              disputeReference: "DSP-1001",
              transactionId: "t-1",
              transactionReference: "TXN-1001",
              amountPaise: "50000",
              customerName: "Aarav Sharma",
              reason: "Verify simulated payment status",
              status: "open",
              resolutionNote: null,
              reviewedByName: null,
              createdAt: "2026-12-03T10:00:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/dispute-activity")) {
      return new Response(JSON.stringify({ activity: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/v1/operations/reports")) {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          report: {
            totalVolumePaise: "100000",
            incomingFundingVolumePaise: "60000",
            outgoingTransferVolumePaise: "40000",
            refundedCount: 1,
            refundedVolumePaise: "5000",
            reversalsCount: 0,
            reversedVolumePaise: "0",
            netFlowPaise: "55000",
            completedCount: 5,
            pendingCount: 0,
            failedCount: 1,
            fundingBreakdown: {
              razorpayCount: 1,
              razorpayVolumePaise: "25000",
              simulatedCount: 2,
              simulatedVolumePaise: "35000",
            },
            velocityMetrics: {
              last24hCount: 3,
              last24hVolumePaise: "60000",
              avgTransactionPaise: "20000",
              activeDaysCount: 1,
            },
            ledgerSummary: {
              totalCreditsPaise: "100000",
              totalDebitsPaise: "100000",
              variancePaise: "0",
              isBalanced: true,
            },
            pythonAnalytics: {
              service: "fastapi-decimal",
              verified: true,
              isBalanced: true,
              variancePaise: "0",
            },
            definitions: {
              grossTransactionVolume: "Gross completed volume.",
              netCustomerFlow: "Net inflow minus refunds and reversals.",
              ledgerInvariant: "Total credits equal debits.",
            },
            dailyActivity: [
              {
                date: "2026-12-03",
                transactionCount: 6,
                completedCount: 5,
                failedCount: 1,
                volumePaise: "100000",
                fundingPaise: "60000",
                transferPaise: "40000",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/overview")) {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          role,
          overview: {
            totalTransactions: 5,
            completedTransactions: 5,
            failedTransactions: 0,
            totalVolumePaise: "500000",
            financeMetrics: {
              incomingFundingVolumePaise: "500000",
              outgoingTransferVolumePaise: "0",
              refundedCount: 0,
              refundedVolumePaise: "0",
              reversedCount: 0,
              reversedVolumePaise: "0",
              activeHoldsCount: 1,
              activeHoldsPaise: "30000",
              pendingSettlements: 0,
            },
            recentActivity: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/calculations/fee")) {
      return new Response(
        JSON.stringify({
          amount_paise: "100000",
          fee_paise: "1500",
          net_amount_paise: "98500",
          total_debit_paise: "101500",
          fee_inr: "15.00",
          rounding_policy: "ROUND_HALF_EVEN",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/calculations/interest")) {
      return new Response(
        JSON.stringify({
          principal_paise: "100000",
          interest_paise: "1603",
          maturity_paise: "101603",
          interest_inr: "16.03",
          day_count_convention: "ACT/365",
          rounding_policy: "ROUND_HALF_EVEN",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/reconciliation")) {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          isBalanced: true,
          totalDebitsPaise: "500000",
          totalCreditsPaise: "500000",
          globalLedgerMatches: true,
          accountCount: 2,
          mismatchCount: 0,
          accounts: [
            {
              accountId: "acc-1",
              code: "FCW-100001",
              accountType: "customer_wallet",
              normalBalance: "credit",
              currency: "INR",
              cachedBalancePaise: "250000",
              ledgerDerivedBalancePaise: "250000",
              cachedHeldBalancePaise: "50000",
              activeHoldsSumPaise: "50000",
              availableBalancePaise: "200000",
              balanceMatches: true,
              holdsMatch: true,
            },
          ],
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
              id: "hold-1",
              holdReference: "HLD-1001",
              accountId: "acc-1",
              walletId: "wal-1",
              walletCode: "FCW-100001",
              destinationWalletId: "wal-2",
              destinationWalletCode: "FCW-100002",
              amountPaise: "50000",
              currency: "INR",
              status: "active",
              reason: "Escrow verification",
              expiresAt: null,
              captureTransactionId: null,
              capturedAt: null,
              releasedAt: null,
              expiredAt: null,
              createdAt: "2026-12-04T10:00:00.000Z",
              updatedAt: "2026-12-04T10:00:00.000Z",
            },
          ],
          pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/settlements")) {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          externalProviderSettlement: false,
          settlements: [
            {
              id: "stl-1",
              settlementReference: "STL-1001",
              transactionId: "tx-1",
              transactionReference: "TXN-1001",
              amountPaise: "50000",
              currency: "INR",
              status: "processing",
              settlementChannel: "internal_simulated",
              failureReason: null,
              settledAt: null,
              createdAt: "2026-12-04T10:00:00.000Z",
              updatedAt: "2026-12-04T10:05:00.000Z",
            },
          ],
          pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/customers")) {
      return new Response(
        JSON.stringify({
          simulatedPlatform: true,
          customers: [
            {
              id: "c-1",
              fullName: "Aarav Sharma",
              walletId: "wal-1",
              walletCode: "FCW-100001",
              balancePaise: "250000",
              heldBalancePaise: "50000",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/transactions")) {
      return new Response(
        JSON.stringify({ transactions: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/operations/audit-logs")) {
      return new Response(JSON.stringify({ auditLogs: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 403 });
  });
}

describe("Staff Role UI Isolation & Charts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders tailored Support Console navigation and hides admin/risk/reports links", async () => {
    mockRoleSession("support_agent");
    render(
      <Providers>
        <OperationsLayout>
          <div>child</div>
        </OperationsLayout>
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Support Console").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("Dispute Queue").length).toBeGreaterThan(0);
    expect(screen.queryByText("Risk Alerts")).not.toBeInTheDocument();
    expect(screen.queryByText("Admin & Audit")).not.toBeInTheDocument();
    expect(screen.queryByText("Refunds & Reversals")).not.toBeInTheDocument();
  });

  it("shows Access Restricted cleanly for support_agent on Risk Alerts instead of permanent loading", async () => {
    mockRoleSession("support_agent");
    render(
      <Providers>
        <OperationsRiskAlertsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Access Restricted for Your Role/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Loading risk alerts/i)).not.toBeInTheDocument();
  });

  it("allows support_agent to mutate disputes while keeping operations_analyst read-only", async () => {
    mockRoleSession("support_agent");
    const firstRender = render(
      <Providers>
        <OperationsDisputesPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("DSP-1001")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Resolve" })).toBeInTheDocument();
    firstRender.unmount();

    vi.restoreAllMocks();
    mockRoleSession("operations_analyst");
    render(
      <Providers>
        <OperationsDisputesPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Read-only access for Operations Analyst/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Resolve" })).not.toBeInTheDocument();
  });

  it("blocks support_agent on Admin page without non-admin warning leak", async () => {
    mockRoleSession("support_agent");
    render(
      <Providers>
        <OperationsAdminPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Access Restricted for Your Role/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Security Audit Logs/i)).not.toBeInTheDocument();
  });

  it("renders Financial Reports SVG charts and Python Decimal verification badge", async () => {
    mockRoleSession("finance_admin");
    render(
      <Providers>
        <OperationsReportsPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByRole("img", { name: /Daily completed transaction volume chart/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Independent Verification: VERIFIED/i)).toBeInTheDocument();
    expect(screen.getByText(/Ledger Invariant: BALANCED/i)).toBeInTheDocument();
  });

  it("converts Financial Calculator fee percentage to integer bps, rejects fractional bps, and avoids developer labels", async () => {
    mockRoleSession("finance_admin");
    render(
      <Providers>
        <OperationsOverviewPage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Finance Administration Overview" })).toBeInTheDocument();
      expect(screen.getByText("Financial Calculator")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Python FastAPI Decimal Simulation/i)).not.toBeInTheDocument();
    expect(screen.getByText(/For estimation purposes only/i)).toBeInTheDocument();

    // Fractional basis point (>2 decimal places) must be rejected without calling API
    fireEvent.change(screen.getByLabelText("Transaction Fee (%)"), {
      target: { value: "1.255" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await waitFor(() => {
      expect(screen.getByText(/up to 2 decimal places/i)).toBeInTheDocument();
    });

    // Valid percentage 1.5% -> 150 bps forwarded cleanly to /api/v1/calculations/fee
    fireEvent.change(screen.getByLabelText("Transaction Fee (%)"), {
      target: { value: "1.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));

    await waitFor(() => {
      expect(screen.getByText("Estimated Transaction Fee")).toBeInTheDocument();
    });
    expect(screen.getByText("₹15.00")).toBeInTheDocument();
    expect(screen.getByText("₹1,016.03")).toBeInTheDocument();
    const feeCall = vi
      .mocked(globalThis.fetch)
      .mock.calls.find(([reqUrl]) => String(reqUrl).includes("/api/v1/calculations/fee"));
    expect(feeCall).toBeDefined();
    expect(String(feeCall?.[1]?.body)).toContain('"feeBps":"150"');
  });

  it("renders Holds, Settlements, Total/Held/Available balances, and Reconciliation cleanly for finance_admin and read-only for operations_analyst", async () => {
    mockRoleSession("finance_admin");
    const finRender = render(
      <Providers>
        <OperationsFinancePage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Checked 2 accounts/i)).toBeInTheDocument();
    });
    expect(screen.getByText("HLD-1001")).toBeInTheDocument();
    expect(screen.getByText("STL-1001")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Hold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release Hold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Capture Hold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expire Hold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark Settled" })).toBeInTheDocument();
    finRender.unmount();

    vi.restoreAllMocks();
    mockRoleSession("operations_analyst");
    render(
      <Providers>
        <OperationsFinancePage />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText("STL-1001")).toBeInTheDocument();
    });
    expect(screen.getByText("HLD-1001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create Hold" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release Hold" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark Settled" })).not.toBeInTheDocument();
  });
});
