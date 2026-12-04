import { Router } from "express";
import { z } from "zod";
import { getDatabasePool } from "../../database/pool.js";
import { requireAuth, requireRoles } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";

const statementQuerySchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  walletId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const MAX_CSV_EXPORT_ROWS = 1000;

export function sanitizeCsvCell(value: string | null | undefined): string {
  const raw = value ?? "";
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatPaiseDecimal(paise: bigint): string {
  const isNeg = paise < 0n;
  const abs = isNeg ? -paise : paise;
  const rupees = abs / 100n;
  const rem = (abs % 100n).toString().padStart(2, "0");
  return `${isNeg ? "-" : ""}${rupees.toString()}.${rem}`;
}

interface ComputedStatement {
  walletId: string;
  walletCode: string;
  currency: string;
  fromDate: string | null;
  toDate: string | null;
  openingBalancePaise: string;
  closingBalancePaise: string;
  totalCreditsPaise: string;
  totalDebitsPaise: string;
  currentAccountBalancePaise: string;
  entries: Array<{
    ledgerEntryId: string;
    transactionId: string;
    transactionReference: string;
    transactionType: string;
    description: string | null;
    entryType: "debit" | "credit";
    debitPaise: string;
    creditPaise: string;
    runningBalancePaise: string;
    createdAt: string;
  }>;
}

async function buildStatementForUser(params: {
  userId: string;
  isStaff: boolean;
  walletId?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<ComputedStatement> {
  if (params.fromDate && params.toDate && params.fromDate > params.toDate) {
    throw new AppError(400, "INVALID_DATE_RANGE", "fromDate must be on or before toDate");
  }

  const pool = getDatabasePool();
  if (!pool) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Database is not configured");
  }

  let walletRow:
    | {
        id: string;
        user_id: string;
        account_id: string;
        wallet_code: string;
        currency: string;
        balance_paise: string;
      }
    | undefined;

  if (params.walletId) {
    const res = await pool.query<{
      id: string;
      user_id: string;
      account_id: string;
      wallet_code: string;
      currency: string;
      balance_paise: string;
    }>(
      `SELECT w.id, w.user_id, w.account_id, w.wallet_code, w.currency, a.balance_paise::text
       FROM fincore.wallets w
       JOIN fincore.accounts a ON a.id = w.account_id
       WHERE w.id = $1`,
      [params.walletId]
    );
    walletRow = res.rows[0];
    if (!walletRow) {
      throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found");
    }
    if (!params.isStaff && walletRow.user_id !== params.userId) {
      throw new AppError(403, "FORBIDDEN", "You cannot access another customer's statement");
    }
  } else {
    const res = await pool.query<{
      id: string;
      user_id: string;
      account_id: string;
      wallet_code: string;
      currency: string;
      balance_paise: string;
    }>(
      `SELECT w.id, w.user_id, w.account_id, w.wallet_code, w.currency, a.balance_paise::text
       FROM fincore.wallets w
       JOIN fincore.accounts a ON a.id = w.account_id
       WHERE w.user_id = $1`,
      [params.userId]
    );
    walletRow = res.rows[0];
    if (!walletRow) {
      throw new AppError(404, "WALLET_NOT_FOUND", "Wallet not found for authenticated user");
    }
  }

  let openingBalance = 0n;
  if (params.fromDate) {
    const openRes = await pool.query<{ opening_paise: string }>(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE -amount_paise END), 0)::text AS opening_paise
       FROM fincore.ledger_entries
       WHERE account_id = $1
         AND created_at < ($2::date)::timestamptz`,
      [walletRow.account_id, params.fromDate]
    );
    openingBalance = BigInt(openRes.rows[0]?.opening_paise ?? "0");
  }

  const values: unknown[] = [walletRow.account_id];
  const conditions = [`le.account_id = $1`];

  if (params.fromDate) {
    values.push(params.fromDate);
    conditions.push(`le.created_at >= ($${values.length}::date)::timestamptz`);
  }
  if (params.toDate) {
    values.push(params.toDate);
    conditions.push(`le.created_at < (($${values.length}::date + INTERVAL '1 day'))::timestamptz`);
  }

  const entriesRes = await pool.query<{
    ledger_entry_id: string;
    transaction_id: string;
    transaction_reference: string;
    transaction_type: string;
    description: string | null;
    entry_type: "debit" | "credit";
    amount_paise: string;
    created_at: string;
  }>(
    `SELECT le.id AS ledger_entry_id,
            t.id AS transaction_id,
            t.reference AS transaction_reference,
            t.transaction_type,
            t.description,
            le.entry_type,
            le.amount_paise::text,
            le.created_at
     FROM fincore.ledger_entries le
     JOIN fincore.transactions t ON t.id = le.transaction_id
     WHERE ${conditions.join(" AND ")}
     ORDER BY le.created_at ASC, le.id ASC`,
    values
  );

  let running = openingBalance;
  let totalCredits = 0n;
  let totalDebits = 0n;

  const computedEntries = entriesRes.rows.map((row) => {
    const amt = BigInt(row.amount_paise);
    if (row.entry_type === "credit") {
      running += amt;
      totalCredits += amt;
    } else {
      running -= amt;
      totalDebits += amt;
    }

    return {
      ledgerEntryId: row.ledger_entry_id,
      transactionId: row.transaction_id,
      transactionReference: row.transaction_reference,
      transactionType: row.transaction_type,
      description: row.description,
      entryType: row.entry_type,
      debitPaise: row.entry_type === "debit" ? amt.toString() : "0",
      creditPaise: row.entry_type === "credit" ? amt.toString() : "0",
      runningBalancePaise: running.toString(),
      createdAt: row.created_at,
    };
  });

  return {
    walletId: walletRow.id,
    walletCode: walletRow.wallet_code,
    currency: walletRow.currency,
    fromDate: params.fromDate ?? null,
    toDate: params.toDate ?? null,
    openingBalancePaise: openingBalance.toString(),
    closingBalancePaise: running.toString(),
    totalCreditsPaise: totalCredits.toString(),
    totalDebitsPaise: totalDebits.toString(),
    currentAccountBalancePaise: walletRow.balance_paise,
    entries: computedEntries,
  };
}

export function createStatementsRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRoles("customer", "operations_analyst", "finance_admin"));

  router.get("/", async (req, res, next) => {
    try {
      const query = statementQuerySchema.parse(req.query);
      const isStaff =
        req.user!.role === "operations_analyst" || req.user!.role === "finance_admin";

      const statement = await buildStatementForUser({
        userId: req.user!.userId,
        isStaff,
        walletId: query.walletId,
        fromDate: query.fromDate,
        toDate: query.toDate,
      });

      const total = statement.entries.length;
      const start = (query.page - 1) * query.limit;
      const pagedEntries = statement.entries.slice(start, start + query.limit);

      res.status(200).json({
        simulatedPlatform: true,
        statement: {
          walletId: statement.walletId,
          walletCode: statement.walletCode,
          currency: statement.currency,
          fromDate: statement.fromDate,
          toDate: statement.toDate,
          openingBalancePaise: statement.openingBalancePaise,
          closingBalancePaise: statement.closingBalancePaise,
          totalCreditsPaise: statement.totalCreditsPaise,
          totalDebitsPaise: statement.totalDebitsPaise,
          currentAccountBalancePaise: statement.currentAccountBalancePaise,
        },
        entries: pagedEntries,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/export", async (req, res, next) => {
    try {
      const query = statementQuerySchema.parse(req.query);
      const isStaff =
        req.user!.role === "operations_analyst" || req.user!.role === "finance_admin";

      const statement = await buildStatementForUser({
        userId: req.user!.userId,
        isStaff,
        walletId: query.walletId,
        fromDate: query.fromDate,
        toDate: query.toDate,
      });

      if (statement.entries.length > MAX_CSV_EXPORT_ROWS) {
        throw new AppError(
          400,
          "EXPORT_LIMIT_EXCEEDED",
          `CSV export is limited to ${MAX_CSV_EXPORT_ROWS} ledger entries; narrow the date range`
        );
      }

      const header = [
        "Date (UTC)",
        "Transaction Reference",
        "Transaction Type",
        "Description",
        "Debit (INR)",
        "Credit (INR)",
        "Running Balance (INR)",
      ].join(",");

      const lines = statement.entries.map((entry) =>
        [
          sanitizeCsvCell(new Date(entry.createdAt).toISOString()),
          sanitizeCsvCell(entry.transactionReference),
          sanitizeCsvCell(entry.transactionType),
          sanitizeCsvCell(entry.description ?? ""),
          sanitizeCsvCell(formatPaiseDecimal(BigInt(entry.debitPaise))),
          sanitizeCsvCell(formatPaiseDecimal(BigInt(entry.creditPaise))),
          sanitizeCsvCell(formatPaiseDecimal(BigInt(entry.runningBalancePaise))),
        ].join(",")
      );

      const csvBody = [header, ...lines].join("\r\n");

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="fincore-statement-${statement.walletCode}.csv"`
      );
      res.status(200).send(csvBody);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
