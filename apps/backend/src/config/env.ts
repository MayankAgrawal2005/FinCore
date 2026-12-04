import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, "../..");
const repoRoot = path.resolve(backendRoot, "../..");

// Load apps/backend/.env first, then fallback to root .env without overriding.
// In test mode, avoid loading developer cloud .env files implicitly.
if (process.env.NODE_ENV !== "test") {
  const backendEnvPath = path.join(backendRoot, ".env");
  const rootEnvPath = path.join(repoRoot, ".env");

  if (fs.existsSync(backendEnvPath)) {
    dotenv.config({ path: backendEnvPath });
  }
  if (fs.existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath });
  }
}

const emptyToUndefined = (value: unknown) => {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
};

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    FRONTEND_URL: z.string().url().default("http://localhost:3000"),
    CORS_ALLOWED_ORIGINS: z.preprocess(emptyToUndefined, z.string().optional()),
    TRUST_PROXY: z.preprocess(emptyToUndefined, z.string().optional()),
    BACKEND_URL: z.string().url().default("http://localhost:5000"),
    ANALYTICS_SERVICE_URL: z.string().url().default("http://localhost:8000"),
    ANALYTICS_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(3000),
    DATABASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    TEST_DATABASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    DATABASE_SSL_MODE: z.enum(["disable", "require", "verify-ca", "verify-full"]).default("verify-full"),
    TEST_DATABASE_SSL_MODE: z.enum(["disable", "require", "verify-ca", "verify-full"]).default("disable"),
    DATABASE_SSL_CA_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
    REDIS_URL: z.string().url().default("redis://localhost:6379"),
    JWT_ACCESS_SECRET: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
    JWT_REFRESH_SECRET: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
    JWT_ACCESS_EXPIRES_IN: z.string().default("1h"),
    DEMO_USER_PASSWORD: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
    PAYMENT_PROVIDER: z.enum(["razorpay", "stripe", "none"]).default("razorpay"),
    RAZORPAY_KEY_ID: z.preprocess(emptyToUndefined, z.string().optional()),
    RAZORPAY_KEY_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
    RAZORPAY_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
    STRIPE_SECRET_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
    STRIPE_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
    MAILTRAP_API_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
    MAILTRAP_INBOX_ID: z.preprocess(emptyToUndefined, z.string().optional()),
    MAILTRAP_SENDER_EMAIL: z.preprocess(emptyToUndefined, z.string().email().optional()),
    TWILIO_ACCOUNT_SID: z.preprocess(emptyToUndefined, z.string().optional()),
    TWILIO_AUTH_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
    TWILIO_FROM_NUMBER: z.preprocess(emptyToUndefined, z.string().optional()),
    TWILIO_TEST_RECIPIENT: z.preprocess(emptyToUndefined, z.string().optional()),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  })
  .superRefine((data, ctx) => {
    if (data.RAZORPAY_KEY_ID && !data.RAZORPAY_KEY_ID.startsWith("rzp_test_")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RAZORPAY_KEY_ID"],
        message: "Only Razorpay test-mode keys (rzp_test_) are allowed in FinCore; live keys are strictly prohibited",
      });
    }
    if (
      data.STRIPE_SECRET_KEY &&
      (data.STRIPE_SECRET_KEY.startsWith("sk_live_") || data.STRIPE_SECRET_KEY.startsWith("rk_live_"))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["STRIPE_SECRET_KEY"],
        message: "Live payment keys (sk_live_/rk_live_) are strictly prohibited in FinCore",
      });
    }
    if (
      data.CORS_ALLOWED_ORIGINS &&
      data.CORS_ALLOWED_ORIGINS.split(",")
        .map((v) => v.trim())
        .some((v) => v === "*")
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CORS_ALLOWED_ORIGINS"],
        message: "Wildcard CORS origin (*) is forbidden in FinCore",
      });
    }
    if (data.NODE_ENV === "production") {
      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: "DATABASE_URL is required in production",
        });
      }
      if (!data.JWT_ACCESS_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_ACCESS_SECRET"],
          message: "JWT_ACCESS_SECRET is required in production",
        });
      }
      if (!data.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_REFRESH_SECRET"],
          message: "JWT_REFRESH_SECRET is required in production",
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
export const PATHS = { backendRoot, repoRoot };
