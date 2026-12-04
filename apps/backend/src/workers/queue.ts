import { Queue, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import type { DependencyCheckResult } from "../utils/analytics-client.js";
import { logger } from "../utils/logger.js";

let redisClient: Redis | null = null;
const registeredQueues: Queue[] = [];

export function buildBullRedisConnection(redisUrl = env.REDIS_URL): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, "");
  const db = dbPath ? Number(dbPath) : undefined;
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    ...(db !== undefined && Number.isInteger(db) ? { db } : {}),
    ...(parsed.protocol === "rediss:" ? { tls: { rejectUnauthorized: true } } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

export function getRedisClient(): Redis {
  if (redisClient) {
    return redisClient;
  }

  redisClient = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectTimeout: 3000,
    ...(env.REDIS_URL.startsWith("rediss:") ? { tls: { rejectUnauthorized: true } } : {}),
    retryStrategy: () => null,
  });

  redisClient.on("error", (err) => {
    logger.warn({ err: err.message }, "Redis connection warning");
  });

  return redisClient;
}

export function createBullQueue(name: string): Queue {
  const connection = buildBullRedisConnection();
  const queue = new Queue(name, {
    connection: {
      ...connection,
      enableOfflineQueue: false,
    },
  });
  queue.on("error", (err) => {
    logger.warn({ queue: name, err: err.message }, "BullMQ queue warning");
  });
  registeredQueues.push(queue);
  return queue;
}

export async function checkRedisConnection(): Promise<DependencyCheckResult> {
  const client = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    enableReadyCheck: false,
    connectTimeout: 2500,
    ...(env.REDIS_URL.startsWith("rediss:") ? { tls: { rejectUnauthorized: true } } : {}),
    retryStrategy: () => null,
  });

  client.on("error", () => {
    // Handled via ping try/catch below.
  });

  const startedAt = Date.now();
  try {
    await client.connect();
    const pong = await client.ping();
    return {
      status: pong === "PONG" ? "ok" : "error",
      latencyMs: Date.now() - startedAt,
      message: pong === "PONG" ? "Redis PING succeeded" : `Unexpected Redis response: ${pong}`,
    };
  } catch (error) {
    return {
      status: "error",
      latencyMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : "Redis connection failed",
    };
  } finally {
    client.disconnect();
  }
}

export async function closeRedisAndQueues(): Promise<void> {
  while (registeredQueues.length > 0) {
    const queue = registeredQueues.pop();
    if (queue) {
      await queue.close();
    }
  }

  if (redisClient) {
    const client = redisClient;
    redisClient = null;
    await client.quit().catch(() => {
      client.disconnect();
    });
  }
}
