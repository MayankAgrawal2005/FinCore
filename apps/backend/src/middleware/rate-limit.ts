import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors.js";

interface BucketEntry {
  timestamps: number[];
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
}

const stores = new Map<string, Map<string, BucketEntry>>();

export function createRateLimiter(options: RateLimiterOptions) {
  const store = new Map<string, BucketEntry>();
  stores.set(options.name, store);

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyFn
      ? options.keyFn(req)
      : `${req.ip ?? "unknown"}:${req.path}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const entry = store.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= options.maxRequests) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      next(
        new AppError(
          429,
          "RATE_LIMIT_EXCEEDED",
          `Too many requests to ${options.name}. Please retry in ${retryAfterSeconds} seconds.`
        )
      );
      return;
    }

    entry.timestamps.push(now);
    store.set(key, entry);
    res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, options.maxRequests - entry.timestamps.length)));
    next();
  };
}

export function clearRateLimiterStore(name?: string): void {
  if (name) {
    stores.get(name)?.clear();
    return;
  }
  for (const map of stores.values()) {
    map.clear();
  }
}
