export type UserRole =
  | "customer"
  | "support_agent"
  | "operations_analyst"
  | "finance_admin"
  | "platform_admin";

export type StaffRole = Exclude<UserRole, "customer">;

export interface RoleNavItem {
  href: string;
  label: string;
}

export interface RoleConfig {
  role: StaffRole;
  displayName: string;
  consoleTitle: string;
  subtitle: string;
  badgeText: string;
  navItems: RoleNavItem[];
}

export interface RolePermissions {
  canViewOverview: boolean;
  canViewCustomers: boolean;
  canViewCustomerBalances: boolean;
  canViewTransactions: boolean;
  canRefundOrReverse: boolean;
  canViewDisputes: boolean;
  canResolveDisputes: boolean;
  canViewRiskAlerts: boolean;
  canUpdateRiskAlerts: boolean;
  canViewReports: boolean;
  canViewReconciliation: boolean;
  canViewHolds: boolean;
  canManageHolds: boolean;
  canViewSettlements: boolean;
  canManageSettlements: boolean;
  canViewOperationalAudit: boolean;
  canManageUsersAndSessions: boolean;
  canViewSecurityAudit: boolean;
  canRunFinancialSimulators: boolean;
}

export const STAFF_ROLES: readonly StaffRole[] = [
  "support_agent",
  "operations_analyst",
  "finance_admin",
  "platform_admin",
];

export const ROLE_CONFIG: Record<StaffRole, RoleConfig> = {
  support_agent: {
    role: "support_agent",
    displayName: "Support Agent",
    consoleTitle: "Support Console",
    subtitle: "Dispute resolution, customer & transaction lookup",
    badgeText: "Support Agent",
    navItems: [
      { href: "/operations", label: "Support Overview" },
      { href: "/operations/disputes", label: "Dispute Queue" },
      { href: "/operations/transactions", label: "Transaction Lookup" },
      { href: "/operations/customers", label: "Customer Lookup" },
    ],
  },
  operations_analyst: {
    role: "operations_analyst",
    displayName: "Operations Analyst",
    consoleTitle: "Operations Analyst Console",
    subtitle: "Transaction monitoring, risk triage, reconciliation & reporting",
    badgeText: "Operations Analyst",
    navItems: [
      { href: "/operations", label: "Operations Overview" },
      { href: "/operations/transactions", label: "Transaction Monitoring" },
      { href: "/operations/risk-alerts", label: "Risk Alerts" },
      { href: "/operations/finance", label: "Reconciliation & Holds" },
      { href: "/operations/disputes", label: "Disputes (Read-Only)" },
      { href: "/operations/reports", label: "Financial Reports" },
    ],
  },
  finance_admin: {
    role: "finance_admin",
    displayName: "Finance Administrator",
    consoleTitle: "Finance Administration Console",
    subtitle: "Refunds, reversals, holds, settlements, ledger & financial reports",
    badgeText: "Finance Admin",
    navItems: [
      { href: "/operations", label: "Finance Overview" },
      { href: "/operations/transactions", label: "Transactions & Ledger" },
      { href: "/operations/adjustments", label: "Refunds & Reversals" },
      { href: "/operations/finance", label: "Holds & Settlements" },
      { href: "/operations/risk-alerts", label: "Risk Monitoring" },
      { href: "/operations/disputes", label: "Disputes (Read-Only)" },
      { href: "/operations/reports", label: "Financial Reports" },
    ],
  },
  platform_admin: {
    role: "platform_admin",
    displayName: "Platform Administrator",
    consoleTitle: "Platform Administration Console",
    subtitle: "Users, RBAC roles, sessions, security audit & system health",
    badgeText: "Platform Admin",
    navItems: [
      { href: "/operations", label: "Platform Overview" },
      { href: "/operations/admin", label: "Users & Role Access" },
      { href: "/operations/audit", label: "Security Audit & Health" },
    ],
  },
};

export const ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  customer: {
    canViewOverview: false,
    canViewCustomers: false,
    canViewCustomerBalances: false,
    canViewTransactions: false,
    canRefundOrReverse: false,
    canViewDisputes: false,
    canResolveDisputes: false,
    canViewRiskAlerts: false,
    canUpdateRiskAlerts: false,
    canViewReports: false,
    canViewReconciliation: false,
    canViewHolds: false,
    canManageHolds: false,
    canViewSettlements: false,
    canManageSettlements: false,
    canViewOperationalAudit: false,
    canManageUsersAndSessions: false,
    canViewSecurityAudit: false,
    canRunFinancialSimulators: true,
  },
  support_agent: {
    canViewOverview: true,
    canViewCustomers: true,
    canViewCustomerBalances: false,
    canViewTransactions: true,
    canRefundOrReverse: false,
    canViewDisputes: true,
    canResolveDisputes: true,
    canViewRiskAlerts: false,
    canUpdateRiskAlerts: false,
    canViewReports: false,
    canViewReconciliation: false,
    canViewHolds: false,
    canManageHolds: false,
    canViewSettlements: false,
    canManageSettlements: false,
    canViewOperationalAudit: false,
    canManageUsersAndSessions: false,
    canViewSecurityAudit: false,
    canRunFinancialSimulators: false,
  },
  operations_analyst: {
    canViewOverview: true,
    canViewCustomers: true,
    canViewCustomerBalances: true,
    canViewTransactions: true,
    canRefundOrReverse: false,
    canViewDisputes: true,
    canResolveDisputes: false,
    canViewRiskAlerts: true,
    canUpdateRiskAlerts: true,
    canViewReports: true,
    canViewReconciliation: true,
    canViewHolds: true,
    canManageHolds: false,
    canViewSettlements: true,
    canManageSettlements: false,
    canViewOperationalAudit: true,
    canManageUsersAndSessions: false,
    canViewSecurityAudit: false,
    canRunFinancialSimulators: true,
  },
  finance_admin: {
    canViewOverview: true,
    canViewCustomers: true,
    canViewCustomerBalances: true,
    canViewTransactions: true,
    canRefundOrReverse: true,
    canViewDisputes: true,
    canResolveDisputes: false,
    canViewRiskAlerts: true,
    canUpdateRiskAlerts: true,
    canViewReports: true,
    canViewReconciliation: true,
    canViewHolds: true,
    canManageHolds: true,
    canViewSettlements: true,
    canManageSettlements: true,
    canViewOperationalAudit: true,
    canManageUsersAndSessions: false,
    canViewSecurityAudit: false,
    canRunFinancialSimulators: true,
  },
  platform_admin: {
    canViewOverview: true,
    canViewCustomers: false,
    canViewCustomerBalances: false,
    canViewTransactions: false,
    canRefundOrReverse: false,
    canViewDisputes: false,
    canResolveDisputes: false,
    canViewRiskAlerts: false,
    canUpdateRiskAlerts: false,
    canViewReports: false,
    canViewReconciliation: false,
    canViewHolds: false,
    canManageHolds: false,
    canViewSettlements: false,
    canManageSettlements: false,
    canViewOperationalAudit: false,
    canManageUsersAndSessions: true,
    canViewSecurityAudit: true,
    canRunFinancialSimulators: false,
  },
};

export function isStaffRole(role: string | undefined): role is StaffRole {
  return Boolean(role && (STAFF_ROLES as readonly string[]).includes(role));
}

export function getRoleConfig(role: string | undefined): RoleConfig {
  if (isStaffRole(role)) {
    return ROLE_CONFIG[role];
  }
  return ROLE_CONFIG.operations_analyst;
}

export function getPermissions(role: string | undefined): RolePermissions {
  if (role && role in ROLE_PERMISSIONS) {
    return ROLE_PERMISSIONS[role as UserRole];
  }
  return ROLE_PERMISSIONS.customer;
}
