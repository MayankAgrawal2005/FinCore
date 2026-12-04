import fs from "node:fs";
import path from "node:path";
import type { ConnectionOptions } from "node:tls";
import { Pool, type PoolClient } from "pg";
import { env, PATHS } from "../config/env.js";
import type { DependencyCheckResult } from "../utils/analytics-client.js";
import { logger } from "../utils/logger.js";

let poolInstance: Pool | null = null;

export function resolveDatabaseConnectionString(
  useTestDb = env.NODE_ENV === "test",
  config: { DATABASE_URL?: string; TEST_DATABASE_URL?: string } = env
): string | undefined {
  // Isolate tests from the cloud Supabase development database.
  if (useTestDb) {
    return config.TEST_DATABASE_URL;
  }
  return config.DATABASE_URL;
}

function isLocalHostname(connectionString?: string): boolean {
  if (!connectionString) return false;
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "postgres-test"
    );
  } catch {
    return false;
  }
}

export function buildTlsConfig(useTestDb = env.NODE_ENV === "test"): false | ConnectionOptions {
  if (useTestDb) {
    if (env.TEST_DATABASE_SSL_MODE === "disable" && isLocalHostname(env.TEST_DATABASE_URL)) {
      return false;
    }
    return { rejectUnauthorized: true };
  }

  if (env.DATABASE_SSL_MODE === "disable") {
    return false;
  }

  const tlsConfig: ConnectionOptions = {
    rejectUnauthorized: true,
  };

  if (env.DATABASE_SSL_CA_PATH) {
    const resolvedCaPath = path.isAbsolute(env.DATABASE_SSL_CA_PATH)
      ? env.DATABASE_SSL_CA_PATH
      : path.resolve(PATHS.repoRoot, env.DATABASE_SSL_CA_PATH);

    if (!fs.existsSync(resolvedCaPath)) {
      throw new Error(`DATABASE_SSL_CA_PATH file not found at: ${resolvedCaPath}`);
    }
    tlsConfig.ca = fs.readFileSync(resolvedCaPath, "utf8");
  }

  return tlsConfig;
}

export function getDatabasePool(): Pool | null {
  if (poolInstance) {
    return poolInstance;
  }

  const connectionString = resolveDatabaseConnectionString();
  if (!connectionString) {
    return null;
  }

  const ssl = buildTlsConfig();
  poolInstance = new Pool({
    connectionString,
    ssl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  poolInstance.on("error", (err) => {
    logger.error({ err: err.message }, "PostgreSQL pool error");
  });

  return poolInstance;
}

export async function checkDatabaseConnection(): Promise<DependencyCheckResult> {
  let pool: Pool | null;
  try {
    pool = getDatabasePool();
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : "Database TLS configuration error",
    };
  }

  if (!pool) {
    return {
      status: "not_configured",
      message:
        env.NODE_ENV === "test"
          ? "TEST_DATABASE_URL is not configured"
          : "DATABASE_URL is not configured",
    };
  }

  const startedAt = Date.now();
  try {
    await pool.query("SELECT 1 AS ok");
    return {
      status: "ok",
      latencyMs: Date.now() - startedAt,
      message: "PostgreSQL SELECT 1 succeeded",
    };
  } catch (error) {
    return {
      status: "error",
      latencyMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : "PostgreSQL connection failed",
    };
  }
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getDatabasePool();
  if (!pool) {
    throw new Error("Database pool is not configured");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (poolInstance) {
    const pool = poolInstance;
    poolInstance = null;
    await pool.end();
  }
}
