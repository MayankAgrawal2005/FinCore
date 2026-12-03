import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("Backend health and readiness endpoints", () => {
  it("GET /health returns 200 and attaches x-request-id", async () => {
    const app = createApp();
    const res = await request(app).get("/health").set("x-request-id", "test-req-123");

    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBe("test-req-123");
    expect(res.body).toMatchObject({
      status: "ok",
      service: "fincore-backend",
      requestId: "test-req-123",
    });
  });

  it("GET /ready returns 200 when all dependencies report ok", async () => {
    const app = createApp({
      readinessChecks: {
        postgres: async () => ({ status: "ok", latencyMs: 2 }),
        redis: async () => ({ status: "ok", latencyMs: 1 }),
        analytics: async () => ({ status: "ok", latencyMs: 3 }),
      },
    });

    const res = await request(app).get("/ready");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ready");
    expect(res.body.dependencies).toEqual({
      postgres: { status: "ok", latencyMs: 2 },
      redis: { status: "ok", latencyMs: 1 },
      analytics: { status: "ok", latencyMs: 3 },
    });
  });

  it("GET /ready returns 503 degraded when a dependency fails", async () => {
    const app = createApp({
      readinessChecks: {
        postgres: async () => ({ status: "not_configured", message: "DATABASE_URL is not configured" }),
        redis: async () => ({ status: "error", message: "ECONNREFUSED" }),
        analytics: async () => ({ status: "ok", latencyMs: 4 }),
      },
    });

    const res = await request(app).get("/ready");

    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.dependencies.postgres.status).toBe("not_configured");
    expect(res.body.dependencies.redis.status).toBe("error");
    expect(res.body.dependencies.analytics.status).toBe("ok");
  });

  it("returns structured 404 JSON for unknown routes", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(res.body.error.requestId).toBeTruthy();
  });
});
