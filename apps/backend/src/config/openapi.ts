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
        responses: {
          "200": {
            description: "API v1 foundation metadata",
          },
        },
      },
    },
  },
};
