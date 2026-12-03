import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import type { DependencyCheckResult } from "../utils/analytics-client.js";
import { logger } from "../utils/logger.js";

let redisClient: Redis | null = null;
const registeredQueues: Queue[] = [];

export function getRedisClient(): Redis {
  if (redisClient) {
    return redisClient;
  }

  redisClient = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectTimeout: 3000,
    retryStrategy: () => null,
  });

  redisClient.on("error", (err) => {
    logger.warn({ err: err.message }, "Redis connection warning");
  });

  return redisClient;
}

export function createBullQueue(name: string): Queue {
  const queue = new Queue(name, {
    connection: {
      url: env.REDIS_URL,
      maxRetriesPerRequest: null,
    },
  });
  registeredQueues.push(queue);
  return queue;
}

export async function checkRedisConnection(): Promise<DependencyCheckResult> {
  const client = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    connectTimeout: 2000,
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
