import { describe, expect, it } from "vitest";
import { resolveApiBaseUrl } from "./api";
import { parsePercentageToBps } from "./money";
import { getPermissions, getRoleConfig, ROLE_CONFIG, ROLE_PERMISSIONS } from "./rbac";

describe("Frontend RBAC Role Matrix", () => {
  it("defines distinct console titles and non-overlapping capabilities for all four staff roles", () => {
    expect(ROLE_CONFIG.support_agent.consoleTitle).toBe("Support Console");
    expect(ROLE_CONFIG.operations_analyst.consoleTitle).toBe("Operations Analyst Console");
    expect(ROLE_CONFIG.finance_admin.consoleTitle).toBe("Finance Administration Console");
    expect(ROLE_CONFIG.platform_admin.consoleTitle).toBe("Platform Administration Console");

    // Support Agent can resolve disputes, cannot refund/reverse, view risk alerts, or access admin
    expect(ROLE_PERMISSIONS.support_agent.canResolveDisputes).toBe(true);
    expect(ROLE_PERMISSIONS.support_agent.canRefundOrReverse).toBe(false);
    expect(ROLE_PERMISSIONS.support_agent.canViewRiskAlerts).toBe(false);
    expect(ROLE_PERMISSIONS.support_agent.canViewCustomerBalances).toBe(false);
    expect(ROLE_PERMISSIONS.support_agent.canManageUsersAndSessions).toBe(false);

    // Operations Analyst monitors risk/reports/reconciliation, cannot mutate disputes or reverse payments
    expect(ROLE_PERMISSIONS.operations_analyst.canViewRiskAlerts).toBe(true);
    expect(ROLE_PERMISSIONS.operations_analyst.canViewReports).toBe(true);
    expect(ROLE_PERMISSIONS.operations_analyst.canResolveDisputes).toBe(false);
    expect(ROLE_PERMISSIONS.operations_analyst.canRefundOrReverse).toBe(false);
    expect(ROLE_PERMISSIONS.operations_analyst.canManageUsersAndSessions).toBe(false);

    // Finance Admin owns financial adjustments, holds, and settlements, cannot resolve disputes or manage admin
    expect(ROLE_PERMISSIONS.finance_admin.canRefundOrReverse).toBe(true);
    expect(ROLE_PERMISSIONS.finance_admin.canManageHolds).toBe(true);
    expect(ROLE_PERMISSIONS.finance_admin.canManageSettlements).toBe(true);
    expect(ROLE_PERMISSIONS.finance_admin.canResolveDisputes).toBe(false);
    expect(ROLE_PERMISSIONS.finance_admin.canManageUsersAndSessions).toBe(false);

    // Platform Admin governs users/sessions/audit/health without financial mutations
    expect(ROLE_PERMISSIONS.platform_admin.canManageUsersAndSessions).toBe(true);
    expect(ROLE_PERMISSIONS.platform_admin.canViewSecurityAudit).toBe(true);
    expect(ROLE_PERMISSIONS.platform_admin.canViewTransactions).toBe(false);
    expect(ROLE_PERMISSIONS.platform_admin.canRefundOrReverse).toBe(false);
    expect(ROLE_PERMISSIONS.platform_admin.canResolveDisputes).toBe(false);
  });

  it("maps sidebar links strictly per role without dead financial links for support or platform admin", () => {
    const supportHrefs = getRoleConfig("support_agent").navItems.map((i) => i.href);
    expect(supportHrefs).not.toContain("/operations/risk-alerts");
    expect(supportHrefs).not.toContain("/operations/admin");
    expect(supportHrefs).not.toContain("/operations/adjustments");

    const platformHrefs = getRoleConfig("platform_admin").navItems.map((i) => i.href);
    expect(platformHrefs).toEqual([
      "/operations",
      "/operations/admin",
      "/operations/audit",
    ]);

    expect(getPermissions("customer").canViewOverview).toBe(false);
  });

  it("converts transaction fee percentages to integer basis points and rejects fractional basis points", () => {
    expect(parsePercentageToBps("1.5")).toBe("150");
    expect(parsePercentageToBps("0.5")).toBe("50");
    expect(parsePercentageToBps("0")).toBe("0");
    expect(parsePercentageToBps("50")).toBe("5000");
    expect(parsePercentageToBps("1.255")).toBeNull();
    expect(parsePercentageToBps("50.01")).toBeNull();
    expect(parsePercentageToBps("-1")).toBeNull();
  });

  it("never falls back to localhost in production builds without NEXT_PUBLIC_API_URL", () => {
    expect(resolveApiBaseUrl(undefined, "production")).toBe("");
    expect(resolveApiBaseUrl("", "production")).toBe("");
    expect(resolveApiBaseUrl("https://fincore-api.onrender.com/", "production")).toBe(
      "https://fincore-api.onrender.com"
    );
    expect(resolveApiBaseUrl(undefined, "development")).toBe("http://localhost:5000");
  });
});
