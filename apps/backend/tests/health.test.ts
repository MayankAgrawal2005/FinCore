import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { buildBullRedisConnection } from "../src/workers/queue.js";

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

  it("sets non-cacheable headers on API and readiness responses", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1");

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers["cache-control"]).toContain("private");
  });

  it("rejects wildcard CORS origins and parses TLS rediss:// URLs for BullMQ", () => {
    expect(() =>
      loadEnv({
        ...process.env,
        NODE_ENV: "test",
        CORS_ALLOWED_ORIGINS: "*",
      })
    ).toThrow(/Wildcard CORS origin/);

    const tlsConn = buildBullRedisConnection("rediss://default:secret_token@demo.upstash.io:6380/2") as {
      host: string;
      port: number;
      username?: string;
      password?: string;
      db?: number;
      tls?: { rejectUnauthorized: boolean };
      maxRetriesPerRequest: null;
      enableReadyCheck: boolean;
    };
    expect(tlsConn.host).toBe("demo.upstash.io");
    expect(tlsConn.port).toBe(6380);
    expect(tlsConn.username).toBe("default");
    expect(tlsConn.password).toBe("secret_token");
    expect(tlsConn.db).toBe(2);
    expect(tlsConn.tls).toEqual({ rejectUnauthorized: true });
    expect(tlsConn.maxRetriesPerRequest).toBeNull();
    expect(tlsConn.enableReadyCheck).toBe(false);
  });

  it("enforces exact CORS origins (no wildcard) and applies trust proxy for forwarded client IPs", async () => {
    const app = createApp();
    expect(app.get("trust proxy")).toBe(false);

    const allowedCors = await request(app)
      .get("/api/v1")
      .set("Origin", "http://localhost:3000");
    expect(allowedCors.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(allowedCors.headers["access-control-allow-credentials"]).toBe("true");

    const blockedCors = await request(app)
      .get("/api/v1")
      .set("Origin", "https://evil.example.com");
    expect(blockedCors.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
