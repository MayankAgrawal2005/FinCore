import { getDatabasePool } from "../../database/pool.js";
import { AppError } from "../../utils/errors.js";

export interface ReconciledAccountRow {
  accountId: string;
  code: string | null;
  accountType: string;
  normalBalance: string;
  currency: string;
  cachedBalancePaise: string;
  ledgerDerivedBalancePaise: string;
  cachedHeldBalancePaise: string;
  activeHoldsSumPaise: string;
  availableBalancePaise: string;
  balanceMatches: boolean;
  holdsMatch: boolean;
}

export interface ReconciliationReport {
  simulatedPlatform: true;
  isBalanced: boolean;
  totalDebitsPaise: string;
  totalCreditsPaise: string;
  globalLedgerMatches: boolean;
  accountCount: number;
  mismatchCount: number;
  accounts: ReconciledAccountRow[];
}

export async function reconcileLedgerAccounts(): Promise<ReconciliationReport> {
  const pool = getDatabasePool();
  if (!pool) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
  }

  const globalRes = await pool.query<{ total_debits: string; total_credits: string }>(`
    SELECT
      COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0)::text AS total_debits,
      COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0)::text AS total_credits
    FROM fincore.ledger_entries
  `);

  const totalDebitsPaise = globalRes.rows[0]?.total_debits ?? "0";
  const totalCreditsPaise = globalRes.rows[0]?.total_credits ?? "0";
  const globalLedgerMatches = totalDebitsPaise === totalCreditsPaise;

  const accountsRes = await pool.query<{
    id: string;
    code: string | null;
    account_type: string;
    normal_balance: string;
    currency: string;
    balance_paise: string;
    held_balance_paise: string;
    ledger_credits: string;
    ledger_debits: string;
    active_holds_sum: string;
  }>(`
    SELECT
      a.id,
      a.code,
      a.account_type,
      a.normal_balance,
      a.currency,
      a.balance_paise::text,
      a.held_balance_paise::text,
      COALESCE(le.credits, 0)::text AS ledger_credits,
      COALESCE(le.debits, 0)::text AS ledger_debits,
      COALESCE(h.active_sum, 0)::text AS active_holds_sum
    FROM fincore.accounts a
    LEFT JOIN (
      SELECT
        account_id,
        SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END) AS credits,
        SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END) AS debits
      FROM fincore.ledger_entries
      GROUP BY account_id
    ) le ON le.account_id = a.id
    LEFT JOIN (
      SELECT
        account_id,
        SUM(amount_paise) AS active_sum
      FROM fincore.holds
      WHERE status = 'active'
      GROUP BY account_id
    ) h ON h.account_id = a.id
    ORDER BY a.created_at ASC, a.id ASC
  `);

  let mismatchCount = 0;
  const accounts: ReconciledAccountRow[] = accountsRes.rows.map((row) => {
    const credits = BigInt(row.ledger_credits);
    const debits = BigInt(row.ledger_debits);
    const derived = row.normal_balance === "debit" ? debits - credits : credits - debits;
    const cachedBalance = BigInt(row.balance_paise);
    const cachedHeld = BigInt(row.held_balance_paise);
    const activeHolds = BigInt(row.active_holds_sum);
    const available = cachedBalance - cachedHeld;

    const balanceMatches = cachedBalance === derived;
    const holdsMatch = cachedHeld === activeHolds;

    if (!balanceMatches || !holdsMatch) {
      mismatchCount += 1;
    }

    return {
      accountId: row.id,
      code: row.code,
      accountType: row.account_type,
      normalBalance: row.normal_balance,
      currency: row.currency,
      cachedBalancePaise: cachedBalance.toString(),
      ledgerDerivedBalancePaise: derived.toString(),
      cachedHeldBalancePaise: cachedHeld.toString(),
      activeHoldsSumPaise: activeHolds.toString(),
      availableBalancePaise: available.toString(),
      balanceMatches,
      holdsMatch,
    };
  });

  return {
    simulatedPlatform: true,
    isBalanced: globalLedgerMatches && mismatchCount === 0,
    totalDebitsPaise,
    totalCreditsPaise,
    globalLedgerMatches,
    accountCount: accounts.length,
    mismatchCount,
    accounts,
  };
}
