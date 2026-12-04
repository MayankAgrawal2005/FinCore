import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import { closeDatabasePool, getDatabasePool, resolveDatabaseConnectionString } from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";

const TEST_DEMO_PASSWORD = "TestDemoPassword123!";

describe("Assessment 01 backend integration tests (isolated local test DB)", () => {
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

  it("registers a customer with zero balance, hashes password, and enforces role=customer", async () => {
    const agent = request.agent(app);

    // Extra role field is rejected by strict Zod schema
    const badRes = await agent.post("/api/v1/auth/register").send({
      email: "attacker@example.com",
      password: "Password123!",
      fullName: "Attacker",
      role: "platform_admin",
    });
    expect(badRes.status).toBe(400);

    const regRes = await agent.post("/api/v1/auth/register").send({
      email: "new.customer@fincore.demo",
      password: "Password123!",
      fullName: "New Customer",
      phone: "+91-9000099999",
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.user).toMatchObject({
      email: "new.customer@fincore.demo",
      role: "customer",
      fullName: "New Customer",
    });
    expect(regRes.body.user.password_hash).toBeUndefined();
    expect(regRes.body.wallet.balancePaise).toBe("0");

    const meRes = await agent.get("/api/v1/auth/me");
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("new.customer@fincore.demo");

    // Verify password is stored hashed in PostgreSQL
    const pool = getDatabasePool()!;
    const dbUser = await pool.query<{ password_hash: string }>(
      `SELECT password_hash FROM fincore.users WHERE email = $1`,
      ["new.customer@fincore.demo"]
    );
    expect(dbUser.rows[0].password_hash).toMatch(/^\$2[aby]\$/);
    expect(dbUser.rows[0].password_hash).not.toBe("Password123!");
  });

  it("rejects unauthenticated requests and CSRF-missing mutations", async () => {
    const unauth = await request(app).get("/api/v1/wallets/me");
    expect(unauth.status).toBe(401);

    const agent = request.agent(app);
    const loginRes = await agent.post("/api/v1/auth/login").send({
      email: "aarav.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    expect(loginRes.status).toBe(200);

    // POST without x-csrf-token must be rejected with 403
    const noCsrf = await agent.post("/api/v1/beneficiaries").send({
      walletCode: "FCW-100002",
      nickname: "No CSRF",
    });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_INVALID");
  });

  it("enforces beneficiary validation, duplicates, self-beneficiary rejection, and ownership", async () => {
    const aarav = request.agent(app);
    const loginA = await aarav.post("/api/v1/auth/login").send({
      email: "aarav.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    const csrfA = loginA.body.csrfToken as string;

    // Duplicate seeded beneficiary FCW-100002 -> 409
    const dupRes = await aarav
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", csrfA)
      .send({ walletCode: "FCW-100002", nickname: "Priya Duplicate" });
    expect(dupRes.status).toBe(409);

    // Self-beneficiary FCW-100001 -> 400
    const selfRes = await aarav
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", csrfA)
      .send({ walletCode: "FCW-100001", nickname: "Myself" });
    expect(selfRes.status).toBe(400);

    // Add newly registered customer wallet, then verify another customer cannot delete it
    const pool = getDatabasePool()!;
    const newWal = await pool.query<{ wallet_code: string }>(
      `SELECT w.wallet_code FROM fincore.wallets w JOIN fincore.users u ON u.id = w.user_id WHERE u.email = 'new.customer@fincore.demo'`
    );
    const newWalletCode = newWal.rows[0].wallet_code;

    const addRes = await aarav
      .post("/api/v1/beneficiaries")
      .set("x-csrf-token", csrfA)
      .send({ walletCode: newWalletCode, nickname: "New Customer" });
    expect(addRes.status).toBe(201);
    const createdBenId = addRes.body.beneficiary.id as string;

    const priya = request.agent(app);
    const loginP = await priya.post("/api/v1/auth/login").send({
      email: "priya.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    const csrfP = loginP.body.csrfToken as string;

    // Priya cannot delete Aarav's beneficiary
    const crossDelete = await priya
      .delete(`/api/v1/beneficiaries/${createdBenId}`)
      .set("x-csrf-token", csrfP);
    expect(crossDelete.status).toBe(404);
  });

  it("executes atomic double-entry transfer, enforces idempotency, rejects invalid/insufficient transfers, and preserves ledger balance", async () => {
    const aarav = request.agent(app);
    const loginA = await aarav.post("/api/v1/auth/login").send({
      email: "aarav.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    const csrfA = loginA.body.csrfToken as string;

    const benList = await aarav.get("/api/v1/beneficiaries");
    const priyaBen = benList.body.beneficiaries.find(
      (b: { walletCode: string }) => b.walletCode === "FCW-100002"
    );
    expect(priyaBen).toBeDefined();

    const beforeWallet = await aarav.get("/api/v1/wallets/me");
    const beforePaise = BigInt(beforeWallet.body.wallet.balancePaise);

    // Invalid amount rejection
    const zeroRes = await aarav
      .post("/api/v1/transfers")
      .set("x-csrf-token", csrfA)
      .send({
        beneficiaryId: priyaBen.id,
        amountPaise: "0",
        idempotencyKey: "bad-zero-1",
      });
    expect(zeroRes.status).toBe(400);

    // Insufficient funds rejection (must roll back cleanly)
    const insufficientRes = await aarav
      .post("/api/v1/transfers")
      .set("x-csrf-token", csrfA)
      .send({
        beneficiaryId: priyaBen.id,
        amountPaise: "999999999",
        idempotencyKey: "insufficient-1",
      });
    expect(insufficientRes.status).toBe(400);
    expect(insufficientRes.body.error.code).toBe("INSUFFICIENT_FUNDS");

    // Successful transfer of INR 100.00 (10000 paise)
    const xferPayload = {
      beneficiaryId: priyaBen.id,
      amountPaise: "10000",
      description: "Integration test transfer",
      idempotencyKey: "valid-xfer-key-001",
    };

    const xferRes = await aarav
      .post("/api/v1/transfers")
      .set("x-csrf-token", csrfA)
      .send(xferPayload);
    expect(xferRes.status).toBe(201);
    expect(xferRes.body.idempotentReplay).toBe(false);
    expect(xferRes.body.transaction.reference).toMatch(/^TXN-/);

    const afterWallet = await aarav.get("/api/v1/wallets/me");
    expect(BigInt(afterWallet.body.wallet.balancePaise)).toBe(beforePaise - 10000n);

    // Duplicate idempotency replay with identical payload -> 200 without double debit
    const replayRes = await aarav
      .post("/api/v1/transfers")
      .set("x-csrf-token", csrfA)
      .send(xferPayload);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(replayRes.body.transaction.reference).toBe(xferRes.body.transaction.reference);

    const afterReplayWallet = await aarav.get("/api/v1/wallets/me");
    expect(BigInt(afterReplayWallet.body.wallet.balancePaise)).toBe(beforePaise - 10000n);

    // Reusing idempotency key with changed amount -> 409 conflict
    const conflictRes = await aarav
      .post("/api/v1/transfers")
      .set("x-csrf-token", csrfA)
      .send({
        ...xferPayload,
        amountPaise: "20000",
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Verify ledger invariants: total debits == total credits & entries are immutable
    const pool = getDatabasePool()!;
    const ledgerSums = await pool.query<{ debits: string; credits: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0)::text AS debits,
         COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0)::text AS credits
       FROM fincore.ledger_entries`
    );
    expect(ledgerSums.rows[0].debits).toBe(ledgerSums.rows[0].credits);

    await expect(
      pool.query(`UPDATE fincore.ledger_entries SET amount_paise = 1 WHERE entry_type = 'debit'`)
    ).rejects.toThrow(/immutable/i);

    // Cross-customer transaction access check: new.customer cannot read Aarav's transaction
    const newCust = request.agent(app);
    await newCust.post("/api/v1/auth/login").send({
      email: "new.customer@fincore.demo",
      password: "Password123!",
    });
    const forbiddenTx = await newCust.get(`/api/v1/transactions/${xferRes.body.transaction.id}`);
    expect(forbiddenTx.status).toBe(404);
  });

  it("supports customer dispute creation, enforces staff authorization, and updates disputes without altering balances", async () => {
    const aarav = request.agent(app);
    const loginA = await aarav.post("/api/v1/auth/login").send({
      email: "aarav.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    const csrfA = loginA.body.csrfToken as string;

    // Customer cannot access operations endpoints -> 403
    const opsBlocked = await aarav.get("/api/v1/operations/overview");
    expect(opsBlocked.status).toBe(403);

    // Find Aarav's newly created transfer to dispute
    const txList = await aarav.get("/api/v1/transactions?limit=10");
    const targetTx = txList.body.transactions.find(
      (t: { description: string | null }) => t.description === "Integration test transfer"
    );
    expect(targetTx).toBeDefined();

    const disputeRes = await aarav
      .post("/api/v1/disputes")
      .set("x-csrf-token", csrfA)
      .send({
        transactionId: targetTx.id,
        reason: "Customer requests simulated transfer audit verification.",
      });
    expect(disputeRes.status).toBe(201);
    const disputeId = disputeRes.body.dispute.id as string;

    const aaravBalanceBefore = (await aarav.get("/api/v1/wallets/me")).body.wallet.balancePaise;

    // Operations analyst logs in for overview & reports, but cannot mutate disputes (Support Agent only)
    const ops = request.agent(app);
    const loginOps = await ops.post("/api/v1/auth/login").send({
      email: "ops.analyst@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    expect(loginOps.status).toBe(200);
    const csrfOps = loginOps.body.csrfToken as string;

    const overviewRes = await ops.get("/api/v1/operations/overview");
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.overview.totalCustomers).toBeGreaterThanOrEqual(3);

    const reportsRes = await ops.get("/api/v1/operations/reports");
    expect(reportsRes.status).toBe(200);
    expect(reportsRes.body.report.completedCount).toBeGreaterThanOrEqual(4);

    const analystDisputeAttempt = await ops
      .patch(`/api/v1/operations/disputes/${disputeId}`)
      .set("x-csrf-token", csrfOps)
      .send({
        status: "resolved",
        resolutionNote: "Unauthorized analyst attempt",
      });
    expect(analystDisputeAttempt.status).toBe(403);

    // Support agent logs in and updates dispute status
    const support = request.agent(app);
    const loginSupport = await support.post("/api/v1/auth/login").send({
      email: "support.agent@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    expect(loginSupport.status).toBe(200);
    const csrfSupport = loginSupport.body.csrfToken as string;

    const resolveRes = await support
      .patch(`/api/v1/operations/disputes/${disputeId}`)
      .set("x-csrf-token", csrfSupport)
      .send({
        status: "resolved",
        resolutionNote: "Verified balanced ledger entries; closed without adjustment.",
      });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.dispute.status).toBe("resolved");

    // Resolving a dispute must NOT alter customer wallet balances
    const aaravBalanceAfter = (await aarav.get("/api/v1/wallets/me")).body.wallet.balancePaise;
    expect(aaravBalanceAfter).toBe(aaravBalanceBefore);

    // Cannot transition from resolved -> in_review
    const invalidTransition = await support
      .patch(`/api/v1/operations/disputes/${disputeId}`)
      .set("x-csrf-token", csrfSupport)
      .send({ status: "in_review" });
    expect(invalidTransition.status).toBe(409);

    // Logout clears session cookie
    const logoutRes = await aarav.post("/api/v1/auth/logout").set("x-csrf-token", csrfA);
    expect(logoutRes.status).toBe(200);
    const afterLogout = await aarav.get("/api/v1/auth/me");
    expect(afterLogout.status).toBe(401);
  });
});
