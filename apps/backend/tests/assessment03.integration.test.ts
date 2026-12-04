import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import {
  closeDatabasePool,
  getDatabasePool,
  resolveDatabaseConnectionString,
  withTransaction,
} from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({
    email,
    password: TEST_DEMO_PASSWORD,
  });
  expect(res.status).toBe(200);
  const csrfToken = res.body.csrfToken as string;
  return { agent, csrfToken, user: res.body.user as { userId: string; role: string } };
}

describe("Assessment 03 Double-Entry Ledger Database integration tests (isolated local test DB)", () => {
  const app = createApp();

  beforeAll(async () => {
    const connStr = resolveDatabaseConnectionString(true);
    if (!connStr) {
      throw new Error("TEST_DATABASE_URL must be configured for integration tests");
    }
    const hostname = new URL(connStr).hostname;
    if (hostname !== "localhost" && hostname !== "127.0.0.1") {
      throw new Error(`Refusing to run destructive test setup on non-local host: ${hostname}`);
    }

    await runMigrations({ direction: "up", useTestDb: true });

    const pool = getDatabasePool()!;
    await pool.query(`
      TRUNCATE TABLE
        fincore.audit_logs,
        fincore.disputes,
        fincore.settlements,
        fincore.holds,
        fincore.reversals,
        fincore.refunds,
        fincore.payment_intents,
        fincore.ledger_entries,
        fincore.transactions,
        fincore.beneficiaries,
        fincore.wallets,
        fincore.customer_profiles,
        fincore.accounts,
        fincore.users
      RESTART IDENTITY CASCADE
    `);

    await runSeed({ useTestDb: true, password: TEST_DEMO_PASSWORD });
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it("enforces database-level ledger balance, immutability (ledger & audit), positive amounts, and FK references", async () => {
    const pool = getDatabasePool()!;

    // 1. Existing seeded ledger entries must be globally balanced
    const initialSum = await pool.query<{ debits: string; credits: string }>(`
      SELECT
        COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0)::text AS debits,
        COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0)::text AS credits
      FROM fincore.ledger_entries
    `);
    expect(initialSum.rows[0].debits).toBe(initialSum.rows[0].credits);

    const sampleAcct = await pool.query<{ id: string }>(`SELECT id FROM fincore.accounts LIMIT 1`);
    const sampleUser = await pool.query<{ id: string }>(`SELECT id FROM fincore.users LIMIT 1`);
    const sampleWallet = await pool.query<{ id: string }>(`SELECT id FROM fincore.wallets LIMIT 1`);
    const acctId = sampleAcct.rows[0].id;
    const userId = sampleUser.rows[0].id;
    const walletId = sampleWallet.rows[0].id;

    // 2. Unbalanced ledger posting rejected at commit by deferred constraint trigger
    await expect(
      withTransaction(async (client) => {
        const txRes = await client.query<{ id: string }>(
          `INSERT INTO fincore.transactions (
             reference, transaction_type, status, initiated_by_user_id,
             source_wallet_id, destination_wallet_id, amount_paise, currency
           )
           VALUES ('TXN-UNBALANCED-TEST-1', 'funding', 'completed', $1, NULL, $2, 1000, 'INR')
           RETURNING id`,
          [userId, walletId]
        );
        await client.query(
          `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
           VALUES ($1, $2, 'credit', 1000, 'INR')`,
          [txRes.rows[0].id, acctId]
        );
      })
    ).rejects.toThrow(/Unbalanced ledger posting/i);

    // 3. Mismatched two-entry posting rejected at commit
    await expect(
      withTransaction(async (client) => {
        const txRes = await client.query<{ id: string }>(
          `INSERT INTO fincore.transactions (
             reference, transaction_type, status, initiated_by_user_id,
             source_wallet_id, destination_wallet_id, amount_paise, currency
           )
           VALUES ('TXN-UNBALANCED-TEST-2', 'funding', 'completed', $1, NULL, $2, 1000, 'INR')
           RETURNING id`,
          [userId, walletId]
        );
        await client.query(
          `INSERT INTO fincore.ledger_entries (transaction_id, account_id, entry_type, amount_paise, currency)
           VALUES
             ($1, $2, 'debit', 1000, 'INR'),
             ($1, $2, 'credit', 900, 'INR')`,
          [txRes.rows[0].id, acctId]
        );
      })
    ).rejects.toThrow(/Unbalanced ledger posting/i);

    // 4. Posted ledger entries are immutable (UPDATE & DELETE blocked)
    const sampleLedger = await pool.query<{ id: string }>(`SELECT id FROM fincore.ledger_entries LIMIT 1`);
    await expect(
      pool.query(`UPDATE fincore.ledger_entries SET amount_paise = 999 WHERE id = $1`, [
        sampleLedger.rows[0].id,
      ])
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query(`DELETE FROM fincore.ledger_entries WHERE id = $1`, [sampleLedger.rows[0].id])
    ).rejects.toThrow(/immutable/i);

    // 5. Audit logs are append-only immutable
    const auditInsert = await pool.query<{ id: string }>(
      `INSERT INTO fincore.audit_logs (actor_user_id, action, entity_type) VALUES ($1, 'TEST_IMMUTABLE', 'system') RETURNING id`,
      [userId]
    );
    await expect(
      pool.query(`UPDATE fincore.audit_logs SET action = 'TAMPERED' WHERE id = $1`, [auditInsert.rows[0].id])
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query(`DELETE FROM fincore.audit_logs WHERE id = $1`, [auditInsert.rows[0].id])
    ).rejects.toThrow(/immutable/i);

    // 6. Invalid financial amounts & FK references rejected by constraints
    await expect(
      pool.query(
        `INSERT INTO fincore.holds (hold_reference, account_id, wallet_id, initiated_by_user_id, amount_paise)
         VALUES ('HLD-ZERO-1', $1, $2, $3, 0)`,
        [acctId, walletId, userId]
      )
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO fincore.holds (hold_reference, account_id, wallet_id, initiated_by_user_id, amount_paise)
         VALUES ('HLD-BADFK-1', '00000000-0000-4000-8000-000000000000', $1, $2, 500)`,
        [walletId, userId]
      )
    ).rejects.toThrow();

    // Verify rolled-back transactions did not persist
    const ghostTx = await pool.query(
      `SELECT id FROM fincore.transactions WHERE reference LIKE 'TXN-UNBALANCED-TEST-%'`
    );
    expect(ghostTx.rows).toHaveLength(0);
  });

  it("supports hold creation, release, capture, expiration, and duplicate processing protection", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");
    const priya = await loginAs(app, "priya.customer@fincore.demo");

    const beforeAcct = await aarav.agent.get("/api/v1/accounts/me");
    expect(beforeAcct.status).toBe(200);
    const postedBefore = BigInt(beforeAcct.body.account.balancePaise);

    // Create a ₹200.00 (20000 paise) hold — reduces available balance without touching posted ledger balance
    const holdRes = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "20000",
        destinationWalletCode: "FCW-100002",
        reason: "Escrow reservation test",
        idempotencyKey: "a03-hold-1",
      });
    expect(holdRes.status).toBe(201);
    const holdId = holdRes.body.hold.id as string;

    const afterHoldAcct = await aarav.agent.get("/api/v1/accounts/me");
    expect(BigInt(afterHoldAcct.body.account.balancePaise)).toBe(postedBefore);
    expect(BigInt(afterHoldAcct.body.account.heldBalancePaise)).toBe(20000n);
    expect(BigInt(afterHoldAcct.body.account.availableBalancePaise)).toBe(postedBefore - 20000n);

    // Idempotency replay returns 200 without double-reserving; changed payload returns 409
    const holdReplay = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "20000",
        destinationWalletCode: "FCW-100002",
        reason: "Escrow reservation test",
        idempotencyKey: "a03-hold-1",
      });
    expect(holdReplay.status).toBe(200);
    expect(holdReplay.body.idempotentReplay).toBe(true);

    const holdConflict = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "30000",
        destinationWalletCode: "FCW-100002",
        reason: "Escrow reservation test",
        idempotencyKey: "a03-hold-1",
      });
    expect(holdConflict.status).toBe(409);

    // Cross-customer release forbidden
    const crossRelease = await priya.agent
      .post(`/api/v1/holds/${holdId}/release`)
      .set("x-csrf-token", priya.csrfToken)
      .send({});
    expect(crossRelease.status).toBe(403);

    // Release hold and verify available balance is restored; duplicate release fails 409
    const releaseRes = await aarav.agent
      .post(`/api/v1/holds/${holdId}/release`)
      .set("x-csrf-token", aarav.csrfToken)
      .send({ reason: "Customer cancelled reservation" });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.hold.status).toBe("released");

    const dupRelease = await aarav.agent
      .post(`/api/v1/holds/${holdId}/release`)
      .set("x-csrf-token", aarav.csrfToken)
      .send({});
    expect(dupRelease.status).toBe(409);
    expect(dupRelease.body.error.code).toBe("INVALID_HOLD_STATE");

    const restoredAcct = await aarav.agent.get("/api/v1/accounts/me");
    expect(BigInt(restoredAcct.body.account.heldBalancePaise)).toBe(0n);

    // Hold #2: Capture creates balanced ledger transfer; duplicate capture fails 409
    const hold2 = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "15000",
        destinationWalletCode: "FCW-100002",
        reason: "Capture test",
        idempotencyKey: "a03-hold-capture-1",
      });
    expect(hold2.status).toBe(201);
    const hold2Id = hold2.body.hold.id as string;

    const priyaBefore = BigInt((await priya.agent.get("/api/v1/accounts/me")).body.account.balancePaise);

    const captureRes = await financeAdmin.agent
      .post(`/api/v1/holds/${hold2Id}/capture`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ description: "Captured hold transfer" });
    expect(captureRes.status).toBe(200);
    expect(captureRes.body.hold.status).toBe("captured");
    expect(captureRes.body.transaction.amountPaise).toBe("15000");

    const dupCapture = await financeAdmin.agent
      .post(`/api/v1/holds/${hold2Id}/capture`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({});
    expect(dupCapture.status).toBe(409);

    const aaravAfterCapture = await aarav.agent.get("/api/v1/accounts/me");
    const priyaAfterCapture = await priya.agent.get("/api/v1/accounts/me");
    expect(BigInt(aaravAfterCapture.body.account.balancePaise)).toBe(postedBefore - 15000n);
    expect(BigInt(aaravAfterCapture.body.account.heldBalancePaise)).toBe(0n);
    expect(BigInt(priyaAfterCapture.body.account.balancePaise)).toBe(priyaBefore + 15000n);

    // Hold #3: Expire hold frees held_balance_paise cleanly
    const hold3 = await aarav.agent
      .post("/api/v1/holds")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        amountPaise: "10000",
        reason: "Expiration test",
        idempotencyKey: "a03-hold-expire-1",
      });
    expect(hold3.status).toBe(201);
    const expireRes = await financeAdmin.agent
      .post(`/api/v1/holds/${hold3.body.hold.id}/expire`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ reason: "Timed out" });
    expect(expireRes.status).toBe(200);
    expect(expireRes.body.hold.status).toBe("expired");
  });

  it("prevents concurrent holds and transfers from overspending available balance", async () => {
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");

    // Register fresh customer, fund with exact ₹100.00 (10000 paise) from Aarav
    const bob = request.agent(app);
    const bobReg = await bob.post("/api/v1/auth/register").send({
      email: "bob.concurrent@fincore.demo",
      password: TEST_DEMO_PASSWORD,
      fullName: "Bob Concurrent",
    });
    expect(bobReg.status).toBe(201);
    const bobCsrf = bobReg.body.csrfToken as string;
    const bobWalletCode = bobReg.body.wallet.walletCode as string;

    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const fundBob = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        recipientWalletCode: bobWalletCode,
        amountPaise: "10000",
        description: "Exact concurrent test funding",
        idempotencyKey: "a03-fund-bob-1",
      });
    expect(fundBob.status).toBe(201);

    // Fire a ₹70.00 hold and a ₹70.00 transfer simultaneously against Bob's ₹100.00 balance.
    // Deterministic account row locking guarantees one succeeds and one rejects with 400 INSUFFICIENT_FUNDS.
    const [concurrentHold, concurrentTransfer] = await Promise.all([
      bob
        .post("/api/v1/holds")
        .set("x-csrf-token", bobCsrf)
        .send({
          amountPaise: "7000",
          reason: "Concurrent hold race",
          idempotencyKey: "a03-bob-race-hold",
        }),
      bob
        .post("/api/v1/transfers")
        .set("x-csrf-token", bobCsrf)
        .send({
          recipientWalletCode: "FCW-100002",
          amountPaise: "7000",
          description: "Concurrent transfer race",
          idempotencyKey: "a03-bob-race-xfer",
        }),
    ]);

    const statuses = [concurrentHold.status, concurrentTransfer.status].sort();
    expect(statuses).toEqual([201, 400]);

    const bobAcct = await bob.get("/api/v1/accounts/me");
    expect(BigInt(bobAcct.body.account.availableBalancePaise)).toBeGreaterThanOrEqual(0n);
    expect(BigInt(bobAcct.body.account.availableBalancePaise)).toBe(3000n);

    // Also verify reconciliation remains 100% consistent
    const recon = await financeAdmin.agent.get("/api/v1/reconciliation");
    expect(recon.status).toBe(200);
    expect(recon.body.isBalanced).toBe(true);
    expect(recon.body.mismatchCount).toBe(0);
  });

  it("enforces internal settlement lifecycle, state transitions, RBAC, and global ledger reconciliation", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");
    const financeAdmin = await loginAs(app, "finance.admin@fincore.demo");
    const opsAnalyst = await loginAs(app, "ops.analyst@fincore.demo");

    // Create transfer for settlement tracking
    const xfer = await aarav.agent
      .post("/api/v1/transfers")
      .set("x-csrf-token", aarav.csrfToken)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "12000",
        description: "Settlement tracked transfer",
        idempotencyKey: "a03-stl-xfer-1",
      });
    expect(xfer.status).toBe(201);
    const txId = xfer.body.transaction.id as string;

    // Customer & ops_analyst cannot create settlement
    const custAttempt = await aarav.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "stl-unauth-1" });
    expect(custAttempt.status).toBe(403);

    const opsAttempt = await opsAnalyst.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", opsAnalyst.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "stl-unauth-2" });
    expect(opsAttempt.status).toBe(403);

    // Finance Admin creates pending internal settlement
    const createStl = await financeAdmin.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "a03-stl-1" });
    expect(createStl.status).toBe(201);
    expect(createStl.body.externalProviderSettlement).toBe(false);
    expect(createStl.body.settlement.status).toBe("pending");
    const settlementId = createStl.body.settlement.id as string;

    // Duplicate settlement for same transaction with new idempotency key fails 409
    const dupStl = await financeAdmin.agent
      .post("/api/v1/settlements")
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ transactionId: txId, idempotencyKey: "a03-stl-2" });
    expect(dupStl.status).toBe(409);
    expect(dupStl.body.error.code).toBe("DUPLICATE_SETTLEMENT");

    // Skipping pending -> settled rejected with 409
    const skipTransition = await financeAdmin.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "settled" });
    expect(skipTransition.status).toBe(409);
    expect(skipTransition.body.error.code).toBe("INVALID_SETTLEMENT_TRANSITION");

    // Valid transition: pending -> processing -> settled
    const toProcessing = await financeAdmin.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "processing" });
    expect(toProcessing.status).toBe(200);
    expect(toProcessing.body.settlement.status).toBe("processing");

    const toSettled = await financeAdmin.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "settled" });
    expect(toSettled.status).toBe(200);
    expect(toSettled.body.settlement.status).toBe("settled");
    expect(toSettled.body.settlement.settledAt).toBeTruthy();

    // Duplicate settlement completion rejected 409
    const dupSettle = await financeAdmin.agent
      .post(`/api/v1/settlements/${settlementId}/transition`)
      .set("x-csrf-token", financeAdmin.csrfToken)
      .send({ status: "settled" });
    expect(dupSettle.status).toBe(409);

    // Reconciliation endpoint enforces staff RBAC and verifies 0 mismatches
    const custRecon = await aarav.agent.get("/api/v1/reconciliation");
    expect(custRecon.status).toBe(403);

    const reconRes = await opsAnalyst.agent.get("/api/v1/reconciliation");
    expect(reconRes.status).toBe(200);
    expect(reconRes.body.isBalanced).toBe(true);
    expect(reconRes.body.globalLedgerMatches).toBe(true);
    expect(reconRes.body.mismatchCount).toBe(0);
    expect(reconRes.body.totalDebitsPaise).toBe(reconRes.body.totalCreditsPaise);
  });
});
