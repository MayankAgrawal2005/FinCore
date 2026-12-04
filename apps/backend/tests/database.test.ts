import { describe, expect, it } from "vitest";
import { buildTlsConfig, resolveDatabaseConnectionString } from "../src/database/pool.js";
import { loadEnv } from "../src/config/env.js";

describe("Database isolation and TLS configuration", () => {
  it("never falls back to DATABASE_URL when resolving test database connection", () => {
    const parsed = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:pass@cloud-db.example.com:5432/postgres",
    });

    expect(parsed.TEST_DATABASE_URL).toBeUndefined();
    expect(resolveDatabaseConnectionString(true, parsed)).toBeUndefined();
  });

  it("enforces TLS certificate validation by default for primary database", () => {
    const tls = buildTlsConfig(false);
    expect(tls).toEqual(expect.objectContaining({ rejectUnauthorized: true }));
  });
});
