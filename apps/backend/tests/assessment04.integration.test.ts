import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/database/migrate.js";
import {
  closeDatabasePool,
  getDatabasePool,
  resolveDatabaseConnectionString,
} from "../src/database/pool.js";
import { runSeed } from "../src/database/seed.js";
import { clearRateLimiterStore } from "../src/middleware/rate-limit.js";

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

describe("Assessment 04 Financial Identity & Authorization integration tests", () => {
  const app = createApp();

  beforeAll(async () => {
    const connStr = resolveDatabaseConnectionString(true);
    if (!connStr) {
      throw new Error("TEST_DATABASE_URL must be configured");
    }
    await runMigrations({ direction: "up", useTestDb: true });
    const pool = getDatabasePool()!;
    await pool.query(`
      TRUNCATE TABLE
        fincore.mfa_challenges,
        fincore.refresh_sessions,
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
    clearRateLimiterStore();
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it("supports refresh token rotation, detects token reuse, and enforces session revocation & logout", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");

    // Extract initial refresh cookie from agent jar / Set-Cookie via manual login
    const rawLogin = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "aarav.customer@fincore.demo", password: TEST_DEMO_PASSWORD });
    expect(rawLogin.status).toBe(200);
    const initialCookies = rawLogin.headers["set-cookie"] as unknown as string[];
    const oldRefreshCookie = initialCookies.find((c) => c.startsWith("fincore_refresh="))!;
    const csrfCookie = initialCookies.find((c) => c.startsWith("fincore_csrf="))!;
    const csrfVal = rawLogin.body.csrfToken as string;

    // 1. Refresh rotation succeeds and returns new cookies
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [oldRefreshCookie, csrfCookie])
      .set("x-csrf-token", csrfVal);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.user.email).toBe("aarav.customer@fincore.demo");
    const rotatedCookies = refreshRes.headers["set-cookie"] as unknown as string[];
    const newRefreshCookie = rotatedCookies.find((c) => c.startsWith("fincore_refresh="))!;
    const newSessionCookie = rotatedCookies.find((c) => c.startsWith("fincore_session="))!;
    const newCsrfCookie = rotatedCookies.find((c) => c.startsWith("fincore_csrf="))!;
    const newCsrfVal = refreshRes.body.csrfToken as string;

    // 2. Replaying old rotated refresh token triggers family revocation (401 REFRESH_TOKEN_REUSED)
    const reuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [oldRefreshCookie, csrfCookie])
      .set("x-csrf-token", csrfVal);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("REFRESH_TOKEN_REUSED");

    // 3. Even the rotated sibling token in the compromised family is now revoked
    const siblingRes = await request(app)
      .get("/api/v1/wallets/me")
      .set("Cookie", [newSessionCookie]);
    expect(siblingRes.status).toBe(401);

    const refreshSibling = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [newRefreshCookie, newCsrfCookie])
      .set("x-csrf-token", newCsrfVal);
    expect(refreshSibling.status).toBe(401);

    // 4. Individual session revocation & logout immediately invalidate access token
    const listSess = await aarav.agent.get("/api/v1/auth/sessions");
    expect(listSess.status).toBe(200);
    const activeSess = listSess.body.sessions.find((s: { isCurrent: boolean }) => s.isCurrent);
    expect(activeSess.isActive).toBe(true);

    const logoutRes = await aarav.agent
      .post("/api/v1/auth/logout")
      .set("x-csrf-token", aarav.csrfToken);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await aarav.agent.get("/api/v1/wallets/me");
    expect(afterLogout.status).toBe(401);
  });

  it("enforces simulated MFA challenge/verify, transaction confirmation, and single-use reauthentication", async () => {
    const aarav = await loginAs(app, "aarav.customer@fincore.demo");

    // Enable simulated MFA with wrong password -> 401
    const badToggle = await aarav.agent
      .post("/api/v1/auth/mfa/toggle")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ enable: true, currentPassword: "WrongPassword!" });
    expect(badToggle.status).toBe(401);

    // Enable simulated MFA with correct password -> 200
    const goodToggle = await aarav.agent
      .post("/api/v1/auth/mfa/toggle")
      .set("x-csrf-token", aarav.csrfToken)
      .send({ enable: true, currentPassword: TEST_DEMO_PASSWORD });
    expect(goodToggle.status).toBe(200);
    expect(goodToggle.body.mfaEnabled).toBe(true);

    // Subsequent login returns mfaRequired: true and random 6-digit challenge
    const mfaAgent = request.agent(app);
    const loginStep1 = await mfaAgent.post("/api/v1/auth/login").send({
      email: "aarav.customer@fincore.demo",
      password: TEST_DEMO_PASSWORD,
    });
    expect(loginStep1.status).toBe(200);
    expect(loginStep1.body.mfaRequired).toBe(true);
    expect(loginStep1.body.simulatedOtpPreview).toMatch(/^\d{6}$/);
    const challengeId = loginStep1.body.challengeId as string;

    // Invalid OTP fails with 401
    const badOtp = await mfaAgent.post("/api/v1/auth/mfa/verify").send({
      challengeId,
      otpCode: "000000" === loginStep1.body.simulatedOtpPreview ? "111111" : "000000",
    });
    expect(badOtp.status).toBe(401);

    // Valid OTP completes login & sets session cookies
    const verifyRes = await mfaAgent.post("/api/v1/auth/mfa/verify").send({
      challengeId,
      otpCode: loginStep1.body.simulatedOtpPreview,
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.user.mfaEnabled).toBe(true);
    const mfaCsrf = verifyRes.body.csrfToken as string;

    // Attempting a transfer while MFA is enabled without x-reauth-token fails with 403 REAUTH_REQUIRED
    const noReauthXfer = await mfaAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", mfaCsrf)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "1000",
        idempotencyKey: "a04-reauth-test-1",
      });
    expect(noReauthXfer.status).toBe(403);
    expect(noReauthXfer.body.error.code).toBe("REAUTH_REQUIRED");

    // Reauthenticate via password -> obtain single-use reauthToken -> transfer succeeds
    const reauthRes = await mfaAgent
      .post("/api/v1/auth/reauthenticate")
      .set("x-csrf-token", mfaCsrf)
      .send({ password: TEST_DEMO_PASSWORD });
    expect(reauthRes.status).toBe(200);
    const reauthToken = reauthRes.body.reauthToken as string;

    const okXfer = await mfaAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", mfaCsrf)
      .set("x-reauth-token", reauthToken)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "1000",
        idempotencyKey: "a04-reauth-test-1",
      });
    expect(okXfer.status).toBe(201);

    // Reusing the consumed reauthToken fails with 403 REAUTH_INVALID
    const reuseTokenXfer = await mfaAgent
      .post("/api/v1/transfers")
      .set("x-csrf-token", mfaCsrf)
      .set("x-reauth-token", reauthToken)
      .send({
        recipientWalletCode: "FCW-100002",
        amountPaise: "1000",
        idempotencyKey: "a04-reauth-test-2",
      });
    expect(reuseTokenXfer.status).toBe(403);
    expect(reuseTokenXfer.body.error.code).toBe("REAUTH_INVALID");

    // Disable MFA cleanly for subsequent tests
    const disableRes = await mfaAgent
      .post("/api/v1/auth/mfa/toggle")
      .set("x-csrf-token", mfaCsrf)
      .send({ enable: false, currentPassword: TEST_DEMO_PASSWORD });
    expect(disableRes.status).toBe(200);
  });

  it("enforces five-role RBAC boundaries and platform_admin user/session governance", async () => {
    const customer = await loginAs(app, "aarav.customer@fincore.demo");
    const support = await loginAs(app, "support.agent@fincore.demo");
    const analyst = await loginAs(app, "ops.analyst@fincore.demo");
    const finance = await loginAs(app, "finance.admin@fincore.demo");
    const platformAdmin = await loginAs(app, "platform.admin@fincore.demo");

    // Support agent can view customer directory and operations overview, but NOT admin users or settlements
    expect((await support.agent.get("/api/v1/operations/customers")).status).toBe(200);
    expect((await customer.agent.get("/api/v1/operations/customers")).status).toBe(403);
    expect((await support.agent.get("/api/v1/admin/users")).status).toBe(403);
    expect((await analyst.agent.get("/api/v1/admin/users")).status).toBe(403);
    expect((await finance.agent.get("/api/v1/admin/users")).status).toBe(403);

    // Security Audit logs: platform_admin only; operational audit logs: analyst/finance only
    expect((await support.agent.get("/api/v1/admin/audit-logs")).status).toBe(403);
    expect((await analyst.agent.get("/api/v1/admin/audit-logs")).status).toBe(403);
    expect((await finance.agent.get("/api/v1/admin/audit-logs")).status).toBe(403);
    expect((await platformAdmin.agent.get("/api/v1/admin/audit-logs")).status).toBe(200);
    expect((await analyst.agent.get("/api/v1/operations/audit-logs")).status).toBe(200);
    expect((await finance.agent.get("/api/v1/operations/audit-logs")).status).toBe(200);
    expect((await support.agent.get("/api/v1/operations/audit-logs")).status).toBe(403);

    // Platform Admin inspects users & sessions, prevents self-demotion
    const usersRes = await platformAdmin.agent.get("/api/v1/admin/users");
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.users.length).toBeGreaterThanOrEqual(6);

    const selfDemote = await platformAdmin.agent
      .patch(`/api/v1/admin/users/${platformAdmin.user.userId}/role`)
      .set("x-csrf-token", platformAdmin.csrfToken)
      .send({ role: "customer" });
    expect(selfDemote.status).toBe(400);
    expect(selfDemote.body.error.code).toBe("SELF_ROLE_DEMOTION");
  });
});
