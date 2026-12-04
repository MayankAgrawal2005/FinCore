import { env } from "./env.js";

const standardErrorResponses = {
  "400": {
    description: "Validation or domain rule failure",
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
    },
  },
  "401": {
    description: "Missing or invalid session cookie",
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
    },
  },
  "403": {
    description: "Insufficient role permissions, ownership violation, or invalid CSRF token",
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
    },
  },
  "404": {
    description: "Requested resource not found or not accessible to actor",
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
    },
  },
  "409": {
    description: "Idempotency conflict, duplicate resource, or invalid state transition",
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
    },
  },
};

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "FinCore Core Financial REST API (Simulated)",
    version: "1.0.0",
    description:
      "Educational simulated INR digital wallet, double-entry ledger, payment intent, refund, reversal, dispute, and statement REST API. All monetary amounts are integer minor units (paise) serialized as decimal strings or safe integers.",
  },
  servers: [
    {
      url: env.BACKEND_URL,
      description: "Local Express Core API",
    },
  ],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: "fincore_session",
        description: "HttpOnly signed JWT session cookie set on login/register.",
      },
      csrfToken: {
        type: "apiKey",
        in: "header",
        name: "x-csrf-token",
        description: "Required on cookie-authenticated POST/PATCH/PUT/DELETE requests; must match fincore_csrf cookie.",
      },
    },
    schemas: {
      ErrorResponse: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: { type: "string", example: "VALIDATION_ERROR" },
              message: { type: "string", example: "Request validation failed" },
              requestId: { type: "string", nullable: true },
              details: { type: "array", items: { type: "object" } },
            },
            required: ["code", "message"],
          },
        },
      },
      PaginationMeta: {
        type: "object",
        properties: {
          page: { type: "integer", example: 1 },
          limit: { type: "integer", example: 15 },
          total: { type: "integer", example: 42 },
          totalPages: { type: "integer", example: 3 },
        },
      },
      TransferRequest: {
        type: "object",
        required: ["amountPaise", "idempotencyKey"],
        properties: {
          beneficiaryId: { type: "string", format: "uuid" },
          recipientWalletCode: { type: "string", example: "FCW-100002" },
          amountPaise: { type: "string", example: "50000", description: "Positive integer paise (INR 500.00)" },
          description: { type: "string", example: "Simulated milestone split" },
          idempotencyKey: { type: "string", example: "xfer-20261204-001" },
        },
      },
      PaymentIntentCreateRequest: {
        type: "object",
        required: ["amountPaise", "idempotencyKey"],
        properties: {
          amountPaise: { type: "string", example: "100000", description: "Positive integer paise (INR 1,000.00)" },
          currency: { type: "string", enum: ["INR"], default: "INR" },
          idempotencyKey: { type: "string", example: "pi-20261204-001" },
        },
      },
      RefundCreateRequest: {
        type: "object",
        required: ["originalTransactionId", "amountPaise", "reason", "idempotencyKey"],
        properties: {
          originalTransactionId: { type: "string", format: "uuid" },
          amountPaise: { type: "string", example: "25000", description: "Full or partial positive paise amount" },
          reason: { type: "string", example: "Customer requested partial refund" },
          idempotencyKey: { type: "string", example: "rfd-20261204-001" },
        },
      },
      ReversalCreateRequest: {
        type: "object",
        required: ["reason", "idempotencyKey"],
        properties: {
          reason: { type: "string", example: "Erroneous duplicate simulated transfer" },
          idempotencyKey: { type: "string", example: "rev-20261204-001" },
        },
      },
    },
  },
  paths: {
    "/health": { get: { summary: "Liveness probe", tags: ["System"], responses: { "200": { description: "Alive" } } } },
    "/ready": {
      get: {
        summary: "Readiness probe (PostgreSQL, Redis, FastAPI)",
        tags: ["System"],
        responses: { "200": { description: "Ready" }, "503": { description: "Degraded" } },
      },
    },
    "/api/v1": { get: { summary: "API v1 metadata", tags: ["System"], responses: { "200": { description: "OK" } } } },
    "/api/v1/auth/register": {
      post: {
        summary: "Register simulated customer account (role fixed to customer)",
        tags: ["Auth"],
        responses: { "201": { description: "Customer registered" }, "400": standardErrorResponses["400"], "409": standardErrorResponses["409"] },
      },
    },
    "/api/v1/auth/login": {
      post: {
        summary: "Authenticate and issue HttpOnly JWT cookie + CSRF token",
        tags: ["Auth"],
        responses: { "200": { description: "Authenticated" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/auth/logout": {
      post: {
        summary: "Clear session and CSRF cookies",
        tags: ["Auth"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        responses: { "200": { description: "Logged out" }, "401": standardErrorResponses["401"], "403": standardErrorResponses["403"] },
      },
    },
    "/api/v1/auth/me": {
      get: {
        summary: "Return authenticated user profile and active CSRF token",
        tags: ["Auth"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Current session" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/customer/profile": {
      get: {
        summary: "Get authenticated customer profile",
        tags: ["Accounts & Wallets"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Profile" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/accounts/me": {
      get: {
        summary: "Get authenticated customer ledger account details",
        tags: ["Accounts & Wallets"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Ledger account metadata" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/wallets/me": {
      get: {
        summary: "Get authenticated customer wallet & summary totals",
        tags: ["Accounts & Wallets"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Wallet summary" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/wallets": {
      get: {
        summary: "List wallets (staff sees all paginated; customer sees own wallet only)",
        tags: ["Accounts & Wallets"],
        security: [{ cookieAuth: [] }],
        parameters: [
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "status", in: "query", schema: { type: "string", enum: ["active", "frozen", "closed"] } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20, maximum: 50 } },
        ],
        responses: { "200": { description: "Paginated wallets" }, "401": standardErrorResponses["401"] },
      },
    },
    "/api/v1/wallets/{id}": {
      get: {
        summary: "Get wallet by ID (ownership or staff enforced)",
        tags: ["Accounts & Wallets"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Wallet detail" }, "403": standardErrorResponses["403"], "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/beneficiaries": {
      get: { summary: "List saved beneficiaries", tags: ["Beneficiaries"], security: [{ cookieAuth: [] }], responses: { "200": { description: "List" } } },
      post: {
        summary: "Add beneficiary by active wallet code",
        tags: ["Beneficiaries"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        responses: { "201": { description: "Created" }, "400": standardErrorResponses["400"], "409": standardErrorResponses["409"] },
      },
    },
    "/api/v1/beneficiaries/{id}": {
      get: {
        summary: "Get single beneficiary owned by authenticated customer",
        tags: ["Beneficiaries"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Beneficiary detail" }, "404": standardErrorResponses["404"] },
      },
      delete: {
        summary: "Delete saved beneficiary owned by customer",
        tags: ["Beneficiaries"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deleted" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/transfers": {
      post: {
        summary: "Execute atomic simulated INR transfer with idempotency and balanced ledger entries",
        tags: ["Transfers & Transactions"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/TransferRequest" } } },
        },
        responses: {
          "201": { description: "Transfer completed" },
          "200": { description: "Idempotent replay of prior completed transfer" },
          "400": standardErrorResponses["400"],
          "409": standardErrorResponses["409"],
        },
      },
    },
    "/api/v1/transactions": {
      get: {
        summary: "List paginated transactions for customer wallet",
        tags: ["Transfers & Transactions"],
        security: [{ cookieAuth: [] }],
        parameters: [
          { name: "status", in: "query", schema: { type: "string", enum: ["pending", "completed", "failed"] } },
          { name: "transactionType", in: "query", schema: { type: "string", enum: ["funding", "transfer", "refund", "reversal"] } },
          { name: "direction", in: "query", schema: { type: "string", enum: ["incoming", "outgoing"] } },
          { name: "fromDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "toDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 10, maximum: 50 } },
        ],
        responses: { "200": { description: "Paginated transactions" }, "400": standardErrorResponses["400"] },
      },
    },
    "/api/v1/transactions/{id}": {
      get: {
        summary: "Get transaction and double-entry ledger postings (ownership enforced)",
        tags: ["Transfers & Transactions"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Transaction detail" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/transactions/{id}/reverse": {
      post: {
        summary: "Reverse an eligible completed transfer (finance_admin only)",
        description: "Creates a linked compensating reversal transaction and opposite balanced ledger entries. Rejects already-reversed or refunded transactions.",
        tags: ["Reversals"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/ReversalCreateRequest" } } },
        },
        responses: {
          "201": { description: "Reversal completed" },
          "200": { description: "Idempotent replay" },
          "400": standardErrorResponses["400"],
          "403": standardErrorResponses["403"],
          "409": standardErrorResponses["409"],
        },
      },
    },
    "/api/v1/payment-intents": {
      post: {
        summary: "Create simulated wallet top-up payment intent (pending; does not credit wallet)",
        description: "Lifecycle: pending -> processing -> succeeded | failed | cancelled. External provider integration is reserved for Assessment 08.",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentIntentCreateRequest" } } },
        },
        responses: {
          "201": { description: "Payment intent created in pending state" },
          "200": { description: "Idempotent replay" },
          "400": standardErrorResponses["400"],
          "409": standardErrorResponses["409"],
        },
      },
      get: {
        summary: "List payment intents (customer sees own; staff sees paginated list)",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Paginated payment intents" } },
      },
    },
    "/api/v1/payment-intents/{id}": {
      get: {
        summary: "Get payment intent by ID (ownership enforced)",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Payment intent" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/payment-intents/{id}/cancel": {
      post: {
        summary: "Cancel a pending or processing payment intent owned by customer",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Cancelled" }, "404": standardErrorResponses["404"], "409": standardErrorResponses["409"] },
      },
    },
    "/api/v1/refunds": {
      post: {
        summary: "Issue full or partial simulated refund for completed transfer (finance_admin only)",
        tags: ["Refunds"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/RefundCreateRequest" } } },
        },
        responses: {
          "201": { description: "Refund completed" },
          "200": { description: "Idempotent replay" },
          "400": standardErrorResponses["400"],
          "403": standardErrorResponses["403"],
          "409": standardErrorResponses["409"],
        },
      },
      get: {
        summary: "List refunds (staff sees all; customers see refunds involving their wallet)",
        tags: ["Refunds"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Paginated refunds" } },
      },
    },
    "/api/v1/refunds/{id}": {
      get: {
        summary: "Get refund detail",
        tags: ["Refunds"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Refund detail" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/reversals": {
      get: {
        summary: "List reversals (staff sees all; customers see reversals involving their wallet)",
        tags: ["Reversals"],
        security: [{ cookieAuth: [] }],
        responses: { "200": { description: "Paginated reversals" } },
      },
    },
    "/api/v1/reversals/{id}": {
      get: {
        summary: "Get reversal detail",
        tags: ["Reversals"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Reversal detail" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/disputes": {
      get: { summary: "List customer disputes", tags: ["Disputes"], security: [{ cookieAuth: [] }], responses: { "200": { description: "List" } } },
      post: { summary: "Create dispute", tags: ["Disputes"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Created" }, "409": standardErrorResponses["409"] } },
    },
    "/api/v1/disputes/{id}": {
      get: {
        summary: "Get dispute details (customer owner or staff)",
        tags: ["Disputes"],
        security: [{ cookieAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Dispute detail" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/statements": {
      get: {
        summary: "Get ledger-backed wallet statement with opening/closing and running balances",
        tags: ["Statements"],
        security: [{ cookieAuth: [] }],
        parameters: [
          { name: "fromDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "toDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "walletId", in: "query", schema: { type: "string", format: "uuid" }, description: "Staff-only filter" },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20, maximum: 100 } },
        ],
        responses: { "200": { description: "Ledger statement" }, "400": standardErrorResponses["400"], "403": standardErrorResponses["403"] },
      },
    },
    "/api/v1/statements/export": {
      get: {
        summary: "Download formula-injection-safe CSV statement (max 1000 rows)",
        tags: ["Statements"],
        security: [{ cookieAuth: [] }],
        parameters: [
          { name: "fromDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "toDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "walletId", in: "query", schema: { type: "string", format: "uuid" } },
        ],
        responses: { "200": { description: "text/csv download" }, "400": standardErrorResponses["400"], "403": standardErrorResponses["403"] },
      },
    },
    "/api/v1/operations/overview": { get: { summary: "Role-tailored staff overview metrics (support_agent, operations_analyst, finance_admin, platform_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Overview" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/transactions": { get: { summary: "Operations transaction monitoring/lookup (support_agent, operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Paginated transactions" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/disputes": { get: { summary: "Operations dispute queue (support_agent, operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Disputes" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/dispute-activity": { get: { summary: "Dispute status audit trail (support_agent, operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Dispute activity" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/disputes/{id}": {
      patch: {
        summary: "Update dispute status (support_agent only: open -> in_review|resolved|rejected; in_review -> resolved|rejected)",
        tags: ["Operations"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        responses: { "200": { description: "Updated" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] },
      },
    },
    "/api/v1/operations/audit-logs": { get: { summary: "Scoped operational & financial audit logs (operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Operational audit logs" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/reports": { get: { summary: "Operations financial aggregates, velocity, funding breakdown & Python ledger check (operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Report" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/holds": {
      post: { summary: "Reserve simulated funds via active hold (customer own wallet or finance_admin)", tags: ["Holds"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Created" }, "200": { description: "Idempotent replay" }, "400": standardErrorResponses["400"], "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
      get: { summary: "List holds (own wallet for customer; all for operations_analyst & finance_admin)", tags: ["Holds"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Paginated holds" }, "403": standardErrorResponses["403"] } },
    },
    "/api/v1/holds/{id}/release": {
      post: { summary: "Release an active hold and restore available balance (customer own or finance_admin)", tags: ["Holds"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Released" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
    },
    "/api/v1/holds/{id}/capture": {
      post: { summary: "Capture an active hold via atomic balanced double-entry transfer (finance_admin only)", tags: ["Holds"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Captured" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
    },
    "/api/v1/holds/{id}/expire": {
      post: { summary: "Expire a stale active hold (finance_admin only)", tags: ["Holds"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Expired" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
    },
    "/api/v1/settlements": {
      post: { summary: "Create internal simulated settlement record (finance_admin only)", tags: ["Settlements"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Created" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
      get: { summary: "List internal settlements (operations_analyst, finance_admin)", tags: ["Settlements"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Paginated settlements" }, "403": standardErrorResponses["403"] } },
    },
    "/api/v1/settlements/{id}/transition": {
      post: { summary: "Transition settlement lifecycle state (finance_admin only)", tags: ["Settlements"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Transitioned" }, "403": standardErrorResponses["403"], "409": standardErrorResponses["409"] } },
    },
    "/api/v1/reconciliation": {
      get: { summary: "Reconcile account cached balances and holds against immutable double-entry ledger (operations_analyst, finance_admin)", tags: ["Reconciliation"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Reconciliation report" }, "403": standardErrorResponses["403"] } },
    },
    "/api/v1/auth/refresh": { post: { summary: "Rotate refresh session cookie and mint fresh access JWT (with reuse detection)", tags: ["Auth"], security: [{ csrfToken: [] }], responses: { "200": { description: "Rotated" }, "401": standardErrorResponses["401"] } } },
    "/api/v1/auth/sessions": { get: { summary: "List authenticated user sessions", tags: ["Auth"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Sessions" } } } },
    "/api/v1/auth/sessions/{id}/revoke": { post: { summary: "Revoke a specific session belonging to current user", tags: ["Auth"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Revoked" } } } },
    "/api/v1/auth/mfa/toggle": { post: { summary: "Enable or disable simulated MFA after password verification", tags: ["Auth"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Updated" } } } },
    "/api/v1/auth/mfa/challenge": { post: { summary: "Issue single-use simulated 6-digit MFA challenge", tags: ["Auth"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Challenge created" } } } },
    "/api/v1/auth/mfa/verify": { post: { summary: "Verify simulated MFA challenge for login or sensitive action", tags: ["Auth"], responses: { "200": { description: "Verified" }, "401": standardErrorResponses["401"] } } },
    "/api/v1/auth/reauthenticate": { post: { summary: "Reauthenticate with password to mint single-use sensitive action token", tags: ["Auth"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Reauthenticated" } } } },
    "/api/v1/admin/users": { get: { summary: "List platform users and roles (platform_admin only)", tags: ["Admin"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Users" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/admin/users/{id}/role": { patch: { summary: "Update user role and revoke target sessions (platform_admin only, last admin protected)", tags: ["Admin"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Updated" }, "400": standardErrorResponses["400"], "403": standardErrorResponses["403"] } } },
    "/api/v1/admin/users/{id}/status": { patch: { summary: "Activate/deactivate user and revoke sessions (platform_admin only, last admin protected)", tags: ["Admin"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Updated" }, "400": standardErrorResponses["400"], "403": standardErrorResponses["403"] } } },
    "/api/v1/admin/sessions": { get: { summary: "List active/recent platform sessions (platform_admin only)", tags: ["Admin"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Sessions" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/admin/sessions/{id}/revoke": { post: { summary: "Revoke target user session (platform_admin only)", tags: ["Admin"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Revoked" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/admin/audit-logs": { get: { summary: "View immutable platform security audit logs (platform_admin only)", tags: ["Admin"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Audit logs" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/calculations/fee": { post: { summary: "Calculate exact Decimal fee via FastAPI service (customer, operations_analyst, finance_admin)", tags: ["Calculations"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Fee breakdown" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/calculations/interest": { post: { summary: "Calculate exact Decimal interest via FastAPI service (customer, operations_analyst, finance_admin)", tags: ["Calculations"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Interest breakdown" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/calculations/statement-summary": { post: { summary: "Calculate exact Decimal statement totals via FastAPI service (customer, operations_analyst, finance_admin)", tags: ["Calculations"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Statement totals" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/calculations/reconcile": { post: { summary: "Cross-check balance vs ledger entries via FastAPI Decimal service (operations_analyst, finance_admin)", tags: ["Calculations"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Reconciliation verification" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/customers": { get: { summary: "Customer directory lookup (balances omitted for support_agent; included for analyst/finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Customers" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/risk-alerts": { get: { summary: "List rule-based decision-support risk alerts (operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Risk alerts" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/operations/risk-alerts/{id}": { patch: { summary: "Triage risk alert status (operations_analyst, finance_admin)", tags: ["Operations"], security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Updated" }, "403": standardErrorResponses["403"] } } },
    "/api/v1/payment-intents/{id}/razorpay/verify": {
      post: {
        summary: "Verify Razorpay Checkout HMAC signature & provider captured payment API status before wallet credit",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        responses: { "200": { description: "Verified and settled (or idempotent replay)" }, "400": standardErrorResponses["400"], "409": standardErrorResponses["409"] },
      },
    },
    "/api/v1/payment-intents/{id}/fail": {
      post: {
        summary: "Mark failed or abandoned checkout payment intent safely without crediting wallet",
        tags: ["Payment Intents"],
        security: [{ cookieAuth: [], csrfToken: [] }],
        responses: { "200": { description: "Marked failed" }, "404": standardErrorResponses["404"] },
      },
    },
    "/api/v1/payment-intents/reconcile": { get: { summary: "Reconcile payment intents against verified webhook events (staff)", tags: ["Payment Intents"], security: [{ cookieAuth: [] }], responses: { "200": { description: "Reconciliation list" } } } },
    "/api/v1/webhooks/razorpay": { post: { summary: "Primary active Razorpay Test Mode raw-body HMAC webhook receiver with deduplication", tags: ["Payment Intents"], responses: { "200": { description: "Processed or deduplicated" }, "400": standardErrorResponses["400"], "503": { description: "Webhook secret not configured" } } } },
    "/api/v1/webhooks/stripe": { post: { summary: "Optional legacy Stripe test-mode raw-body webhook receiver", tags: ["Payment Intents"], responses: { "200": { description: "Processed or deduplicated" }, "400": standardErrorResponses["400"] } } },
  },
};
