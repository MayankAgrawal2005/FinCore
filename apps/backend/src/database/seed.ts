import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import bcrypt from "bcrypt";
import { Pool, type PoolClient } from "pg";
import { env } from "../config/env.js";
import { buildTlsConfig, resolveDatabaseConnectionString } from "./pool.js";

export type UserRole =
  | "customer"
  | "support_agent"
  | "operations_analyst"
  | "finance_admin"
  | "platform_admin";

interface SeedUserSpec {
  email: string;
  role: UserRole;
  fullName: string;
  phone: string;
  walletCode?: string;
}

const DEMO_USERS: SeedUserSpec[] = [
  {
    email: "aarav.customer@fincore.demo",
    role: "customer",
    fullName: "Aarav Sharma",
    phone: "+91-9000000001",
    walletCode: "FCW-100001",
  },
  {
    email: "priya.customer@fincore.demo",
    role: "customer",
    fullName: "Priya Nair",
    phone: "+91-9000000002",
    walletCode: "FCW-100002",
  },
  {
    email: "support.agent@fincore.demo",
    role: "support_agent",
    fullName: "Rohan Mehta",
    phone: "+91-9000000010",
  },
  {
    email: "ops.analyst@fincore.demo",
    role: "operations_analyst",
    fullName: "Ananya Rao",
    phone: "+91-9000000011",
  },
  {
    email: "finance.admin@fincore.demo",
    role: "finance_admin",
    fullName: "Vikram Kulkarni",
    phone: "+91-9000000012",
  },
  {
    email: "platform.admin@fincore.demo",
    role: "platform_admin",
    fullName: "Meera Krishnan",
    phone: "+91-9000000013",
  },
];

async function ensureSystemFundingAccount(client: PoolClient): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM fincore.accounts WHERE code = 'SYSTEM_SIMULATED_FUNDING'`
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO fincore.accounts (code, account_type, normal_balance, currency, balance_paise)
     VALUES ('SYSTEM_SIMULATED_FUNDING', 'system_funding', 'debit', 'INR', 0)
     RETURNING id`
  );
  return inserted.rows[0].id;
}

async function ensureUserAndWallet(
  client: PoolClient,
  spec: SeedUserSpec,
  passwordHash: string,
  syncPassword: boolean
): Promise<{ userId: string; walletId?: string; accountId?: string }> {
  const existingUser = await client.query<{ id: string }>(
    `SELECT id FROM fincore.users WHERE email = $1`,
    [spec.email]
  );

  let userId: string;
  if (existingUser.rows[0]) {
    userId = existingUser.rows[0].id;
    if (syncPassword) {
      await client.query(`UPDATE fincore.users SET password_hash = $2, updated_at = NOW() WHERE id = $1`, [
        userId,
        passwordHash,
      ]);
    }
  } else {
    const insertedUser = await client.query<{ id: string }>(
      `INSERT INTO fincore.users (email, password_hash, role, is_active)
       VALUES ($1, $2, $3, TRUE)
       RETURNING id`,
      [spec.email, passwordHash, spec.role]
    );
    userId = insertedUser.rows[0].id;
  }

  await client.query(
    `INSERT INTO fincore.customer_profiles (user_id, full_name, phone, kyc_status)
     VALUES ($1, $2, $3, 'simulated_verified')
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, spec.fullName, spec.phone]
  );

  if (!spec.walletCode) {
    return { userId };
  }

  const existingWallet = await client.query<{ id: string; account_id: string }>(
    `SELECT id, account_id FROM fincore.wallets WHERE user_id = $1`,
    [userId]
  );
  if (existingWallet.rows[0]) {
    return {
      userId,
      walletId: existingWallet.rows[0].id,
      accountId: existingWallet.rows[0].account_id,
    };
  }

  const insertedAccount = await client.query<{ id: string }>(
    `INSERT INTO fincore.accounts (account_type, normal_balance, currency, balance_paise)
     VALUES ('customer_wallet', 'credit', 'INR', 0)
     RETURNING id`
  );
  const accountId = insertedAccount.rows[0].id;

  const insertedWallet = await client.query<{ id: string }>(
    `INSERT INTO fincore.wallets (user_id, account_id, wallet_code, currency, status)
     VALUES ($1, $2, $3, 'INR', 'active')
     RETURNING id`,
    [userId, accountId, spec.walletCode]
  );

  return {
    userId,
    walletId: insertedWallet.rows[0].id,
    accountId,
  };
}

async function seedBalancedFunding(
  client: PoolClient,
  params: {
    reference: string;
    systemAccountId: string;
    initiatedByUserId: string;
    destinationWalletId: string;
    destinationAccountId: string;
    amountPaise: string;
    description: string;
  }
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM fincore.transactions WHERE reference = $1`,
    [params.reference]
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }

  const txResult = await client.query<{ id: string }>(
    `INSERT INTO fincore.transactions (
       reference, transaction_type, status, initiated_by_user_id,
       source_wallet_id, destination_wallet_id, amount_paise, currency, description
     )
     VALUES ($1, 'funding', 'completed', $2, NULL, $3, $4::bigint, 'INR', $5)
     RETURNING id`,
    [
      params.reference,
      params.initiatedByUserId,
      params.destinationWalletId,
      params.amountPaise,
      params.description,
    ]
  );
  const transactionId = txResult.rows[0].id;

  // Deterministic lock order on accounts before updating cached balances
  const lockIds = [params.systemAccountId, params.destinationAccountId].sort();
  await client.query(`SELECT id FROM fincore.accounts WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [
    lockIds,
  ]);

  await client.query(
    `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
     VALUES
       ($1, $2, 'debit', $4::bigint, 'INR'),
       ($1, $3, 'credit', $4::bigint, 'INR')`,
    [transactionId, params.systemAccountId, params.destinationAccountId, params.amountPaise]
  );

  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
    [params.systemAccountId, params.amountPaise]
  );
  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
    [params.destinationAccountId, params.amountPaise]
  );

  return transactionId;
}

async function seedCompletedTransfer(
  client: PoolClient,
  params: {
    reference: string;
    initiatedByUserId: string;
    sourceWalletId: string;
    sourceAccountId: string;
    destinationWalletId: string;
    destinationAccountId: string;
    amountPaise: string;
    description: string;
  }
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM fincore.transactions WHERE reference = $1`,
    [params.reference]
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }

  const lockIds = [params.sourceAccountId, params.destinationAccountId].sort();
  await client.query(`SELECT id FROM fincore.accounts WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [
    lockIds,
  ]);

  const txResult = await client.query<{ id: string }>(
    `INSERT INTO fincore.transactions (
       reference, transaction_type, status, initiated_by_user_id,
       source_wallet_id, destination_wallet_id, amount_paise, currency, description
     )
     VALUES ($1, 'transfer', 'completed', $2, $3, $4, $5::bigint, 'INR', $6)
     RETURNING id`,
    [
      params.reference,
      params.initiatedByUserId,
      params.sourceWalletId,
      params.destinationWalletId,
      params.amountPaise,
      params.description,
    ]
  );
  const transactionId = txResult.rows[0].id;

  await client.query(
    `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
     VALUES
       ($1, $2, 'debit', $4::bigint, 'INR'),
       ($1, $3, 'credit', $4::bigint, 'INR')`,
    [transactionId, params.sourceAccountId, params.destinationAccountId, params.amountPaise]
  );

  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise - $2::bigint, updated_at = NOW() WHERE id = $1`,
    [params.sourceAccountId, params.amountPaise]
  );
  await client.query(
    `UPDATE fincore.accounts SET balance_paise = balance_paise + $2::bigint, updated_at = NOW() WHERE id = $1`,
    [params.destinationAccountId, params.amountPaise]
  );

  return transactionId;
}

async function seedFailedTransferRecord(
  client: PoolClient,
  params: {
    reference: string;
    initiatedByUserId: string;
    sourceWalletId: string;
    destinationWalletId: string;
    amountPaise: string;
    description: string;
    failureReason: string;
  }
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM fincore.transactions WHERE reference = $1`,
    [params.reference]
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }

  const txResult = await client.query<{ id: string }>(
    `INSERT INTO fincore.transactions (
       reference, transaction_type, status, initiated_by_user_id,
       source_wallet_id, destination_wallet_id, amount_paise, currency, description, failure_reason
     )
     VALUES ($1, 'transfer', 'failed', $2, $3, $4, $5::bigint, 'INR', $6, $7)
     RETURNING id`,
    [
      params.reference,
      params.initiatedByUserId,
      params.sourceWalletId,
      params.destinationWalletId,
      params.amountPaise,
      params.description,
      params.failureReason,
    ]
  );
  return txResult.rows[0].id;
}

export async function runSeed(options: { useTestDb?: boolean; password?: string } = {}): Promise<{
  generatedPassword?: string;
}> {
  const useTestDb = options.useTestDb ?? process.env.NODE_ENV === "test";
  const connectionString = resolveDatabaseConnectionString(useTestDb);
  const targetLabel = useTestDb ? "TEST_DATABASE_URL" : "DATABASE_URL";

  if (!connectionString) {
    throw new Error(`[db:seed] ${targetLabel} is not configured.`);
  }

  const configuredPassword = options.password ?? env.DEMO_USER_PASSWORD ?? process.env.DEMO_USER_PASSWORD;
  const generatedPassword = configuredPassword ? undefined : crypto.randomBytes(12).toString("base64url");
  const rawPassword = configuredPassword ?? generatedPassword!;
  const passwordHash = await bcrypt.hash(rawPassword, 10);

  const pool = new Pool({
    connectionString,
    ssl: buildTlsConfig(useTestDb),
    connectionTimeoutMillis: 5_000,
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const systemAccountId = await ensureSystemFundingAccount(client);
    const createdUsers = new Map<string, { userId: string; walletId?: string; accountId?: string }>();

    for (const spec of DEMO_USERS) {
      const record = await ensureUserAndWallet(client, spec, passwordHash, Boolean(configuredPassword));
      createdUsers.set(spec.email, record);
    }

    const aarav = createdUsers.get("aarav.customer@fincore.demo")!;
    const priya = createdUsers.get("priya.customer@fincore.demo")!;
    const opsAnalyst = createdUsers.get("ops.analyst@fincore.demo")!;

    // Idempotent beneficiaries
    await client.query(
      `INSERT INTO fincore.beneficiaries (owner_user_id, recipient_wallet_id, nickname)
       VALUES ($1, $2, 'Priya Nair'), ($3, $4, 'Aarav Sharma')
       ON CONFLICT (owner_user_id, recipient_wallet_id) DO NOTHING`,
      [aarav.userId, priya.walletId!, priya.userId, aarav.walletId!]
    );

    // Balanced simulated opening funding
    await seedBalancedFunding(client, {
      reference: "TXN-SEED-FUND-0001",
      systemAccountId,
      initiatedByUserId: opsAnalyst.userId,
      destinationWalletId: aarav.walletId!,
      destinationAccountId: aarav.accountId!,
      amountPaise: "2500000", // INR 25,000.00
      description: "Simulated opening wallet allocation",
    });

    await seedBalancedFunding(client, {
      reference: "TXN-SEED-FUND-0002",
      systemAccountId,
      initiatedByUserId: opsAnalyst.userId,
      destinationWalletId: priya.walletId!,
      destinationAccountId: priya.accountId!,
      amountPaise: "1500000", // INR 15,000.00
      description: "Simulated opening wallet allocation",
    });

    // Sample completed transfer
    const completedTxId = await seedCompletedTransfer(client, {
      reference: "TXN-SEED-XFER-0001",
      initiatedByUserId: aarav.userId,
      sourceWalletId: aarav.walletId!,
      sourceAccountId: aarav.accountId!,
      destinationWalletId: priya.walletId!,
      destinationAccountId: priya.accountId!,
      amountPaise: "250000", // INR 2,500.00
      description: "Simulated sprint milestone transfer",
    });

    // Sample failed transfer attempt (0 ledger entries)
    const failedTxId = await seedFailedTransferRecord(client, {
      reference: "TXN-SEED-FAIL-0001",
      initiatedByUserId: aarav.userId,
      sourceWalletId: aarav.walletId!,
      destinationWalletId: priya.walletId!,
      amountPaise: "50000000", // INR 5,00,000.00
      description: "Simulated oversized transfer attempt",
      failureReason: "Insufficient available wallet balance",
    });

    // Sample disputes
    await client.query(
      `INSERT INTO fincore.disputes (
         dispute_reference, transaction_id, raised_by_user_id, reason, status
       )
       VALUES ($1, $2, $3, $4, 'open')
       ON CONFLICT (dispute_reference) DO NOTHING`,
      [
        "DSP-SEED-0001",
        completedTxId,
        aarav.userId,
        "Verify simulated transfer settlement timing with beneficiary.",
      ]
    );

    await client.query(
      `INSERT INTO fincore.disputes (
         dispute_reference, transaction_id, raised_by_user_id, reason, status, reviewed_by_user_id
       )
       VALUES ($1, $2, $3, $4, 'in_review', $5)
       ON CONFLICT (dispute_reference) DO NOTHING`,
      [
        "DSP-SEED-0002",
        failedTxId,
        aarav.userId,
        "Review why high-value simulated transfer attempt was declined.",
        opsAnalyst.userId,
      ]
    );

    await client.query("COMMIT");
    return { generatedPassword };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const useTestDb = process.argv.includes("--test-db") || process.env.NODE_ENV === "test";
  runSeed({ useTestDb })
    .then(({ generatedPassword }) => {
      console.log(`[db:seed] Seed completed idempotently (${useTestDb ? "TEST_DATABASE_URL" : "DATABASE_URL"}).`);
      if (generatedPassword) {
        console.log(
          `[db:seed] Generated local demo password (set DEMO_USER_PASSWORD in apps/backend/.env to reuse): ${generatedPassword}`
        );
      } else {
        console.log("[db:seed] Used DEMO_USER_PASSWORD from environment.");
      }
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[db:seed] Failed: ${message}`);
      process.exit(1);
    });
}
