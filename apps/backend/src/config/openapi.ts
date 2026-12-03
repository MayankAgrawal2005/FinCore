import { env } from "./env.js";

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "FinCore Core API (Simulated)",
    version: "0.1.0",
    description:
      "Educational simulated digital wallet, double-entry ledger, and payment processing REST API. Foundation phase endpoints.",
  },
  servers: [
    {
      url: env.BACKEND_URL,
      description: "Local Express Core API",
    },
  ],
  paths: {
    "/health": {
      get: {
        summary: "Liveness probe",
        tags: ["System"],
        responses: {
          "200": {
            description: "Backend process is alive",
          },
        },
      },
    },
    "/ready": {
      get: {
        summary: "Readiness probe across PostgreSQL, Redis, and FastAPI analytics",
        tags: ["System"],
        responses: {
          "200": {
            description: "All dependencies are ready",
          },
          "503": {
            description: "One or more dependencies are degraded or not configured",
          },
        },
      },
    },
    "/api/v1": {
      get: {
        summary: "API v1 metadata",
        tags: ["System"],
        responses: { "200": { description: "API v1 metadata" } },
      },
    },
    "/api/v1/auth/register": { post: { summary: "Register simulated customer account", tags: ["Auth"] } },
    "/api/v1/auth/login": { post: { summary: "Log in with email and password", tags: ["Auth"] } },
    "/api/v1/auth/logout": { post: { summary: "Log out current session", tags: ["Auth"] } },
    "/api/v1/auth/me": { get: { summary: "Get authenticated user and CSRF token", tags: ["Auth"] } },
    "/api/v1/customer/profile": { get: { summary: "Get authenticated customer profile", tags: ["Customer"] } },
    "/api/v1/wallets/me": { get: { summary: "Get authenticated customer wallet and summary", tags: ["Customer"] } },
    "/api/v1/beneficiaries": {
      get: { summary: "List saved beneficiaries", tags: ["Beneficiaries"] },
      post: { summary: "Add beneficiary by wallet code", tags: ["Beneficiaries"] },
    },
    "/api/v1/beneficiaries/{id}": { delete: { summary: "Remove saved beneficiary", tags: ["Beneficiaries"] } },
    "/api/v1/transfers": { post: { summary: "Execute atomic simulated INR transfer", tags: ["Transfers"] } },
    "/api/v1/transactions": { get: { summary: "List paginated customer transactions", tags: ["Transactions"] } },
    "/api/v1/transactions/{id}": { get: { summary: "Get customer transaction detail", tags: ["Transactions"] } },
    "/api/v1/disputes": {
      get: { summary: "List customer disputes", tags: ["Disputes"] },
      post: { summary: "Submit dispute for eligible transaction", tags: ["Disputes"] },
    },
    "/api/v1/operations/overview": { get: { summary: "Operations dashboard summary metrics", tags: ["Operations"] } },
    "/api/v1/operations/transactions": { get: { summary: "Operations paginated transaction monitoring", tags: ["Operations"] } },
    "/api/v1/operations/disputes": { get: { summary: "Operations dispute queue", tags: ["Operations"] } },
    "/api/v1/operations/disputes/{id}": { patch: { summary: "Update dispute status with resolution note", tags: ["Operations"] } },
    "/api/v1/operations/reports": { get: { summary: "Operations financial aggregates and daily report", tags: ["Operations"] } },
  },
};
