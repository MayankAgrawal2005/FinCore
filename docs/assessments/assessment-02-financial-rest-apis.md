# Assessment 02 — Financial REST APIs

## 1. Objective
Implement validated account, wallet, beneficiary, transfer, payment intent, refund, reversal, dispute, and statement REST APIs under `/api/v1` with consistent error envelopes, strict server-side RBAC/ownership checks, idempotency protection, balanced double-entry ledger postings, and OpenAPI/Swagger documentation.

**Educational Scope Notice:** FinCore uses simulated INR balances (`BIGINT` minor units `paise`), synthetic seeded users, and placeholder `stripe_sandbox_pending` payment intents. No real money or live payment credentials are used; provider webhooks and settlement completion belong to Assessment 08.

---

## 2. API Coverage & Implementation Checklist

| Area | Implemented Endpoints | Status |
|---|---|---|
| **Accounts & Wallets** | `GET /api/v1/accounts/me`, `GET /api/v1/wallets/me`, `GET /api/v1/wallets`, `GET /api/v1/wallets/:id` | Completed & Tested |
| **Beneficiaries** | `GET /api/v1/beneficiaries`, `GET /api/v1/beneficiaries/:id`, `POST /api/v1/beneficiaries`, `DELETE /api/v1/beneficiaries/:id` | Completed & Tested |
| **Transfers & Transactions** | `POST /api/v1/transfers`, `GET /api/v1/transactions` (`transactionType`, `fromDate <= toDate`), `GET /api/v1/transactions/:id` | Completed & Tested |
| **Payment Intents** | `POST /api/v1/payment-intents`, `GET /api/v1/payment-intents`, `GET /api/v1/payment-intents/:id`, `POST /api/v1/payment-intents/:id/cancel` | Completed & Tested |
| **Refunds (`finance_admin`)** | `POST /api/v1/refunds`, `GET /api/v1/refunds`, `GET /api/v1/refunds/:id` | Completed & Tested |
| **Reversals (`finance_admin`)** | `POST /api/v1/transactions/:id/reverse`, `GET /api/v1/reversals`, `GET /api/v1/reversals/:id` | Completed & Tested |
| **Disputes** | `POST /api/v1/disputes`, `GET /api/v1/disputes`, `GET /api/v1/disputes/:id`, `PATCH /api/v1/disputes/:id/status` | Completed & Tested |
| **Statements & CSV Export** | `GET /api/v1/statements`, `GET /api/v1/statements/export` | Completed & Tested |
| **Error Handling & Docs** | `400 INVALID_JSON` in `error-handler.ts`, `requestIdMiddleware` mounted before `express.json()`, `/api/openapi.json`, `/api/docs` | Completed & Tested |

---

## 3. Architecture & Financial Correctness Design

1. **Database Migration (`database/migrations/002_assessment_02_financial_apis.sql`)**
   - Extends `fincore.transactions` (`chk_transactions_type` allowing `funding`, `transfer`, `refund`, `reversal`, plus `related_transaction_id`).
   - Adds `fincore.payment_intents` (actor-scoped idempotency unique index, positive `amount_paise`, `INR` constraint, valid statuses `pending | processing | succeeded | failed | cancelled`).
   - Adds `fincore.refunds` and `fincore.reversals` linked to `original_transaction_id` and compensating ledger transactions (`refund_transaction_id` / `reversal_transaction_id`).
   - Unique constraint on `reversals(original_transaction_id)` prevents duplicate reversals at the database layer.

2. **Double-Entry Refunds & Reversals**
   - Executed strictly within a single PostgreSQL transaction (`withTransaction`).
   - Original transaction row is locked `FOR UPDATE` first to serialize concurrent refund/reversal requests against the same transfer.
   - Deterministic `ORDER BY id ASC FOR UPDATE` locks participating ledger accounts (`sender`, `recipient`) to eliminate deadlocks.
   - Enforces cumulative refund cap (`refunded + amount <= original`), blocks refund on reversed transactions, blocks reversal on refunded or already-reversed transactions, checks recipient available funds before debiting, appends balanced debit/credit entries, and updates cached account balances.
   - Restricted strictly to `finance_admin` server-side (`requireRoles("finance_admin")`) and gated in Operations UI behind confirmation dialogs.

3. **Statements & CSV Safety**
   - Opening, closing, credit, debit, and chronological running balances are computed with JavaScript `BigInt` over PostgreSQL `BIGINT` ledger postings.
   - CSV export (`GET /api/v1/statements/export`) sanitizes leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) to mitigate CSV formula injection.

4. **Minimal Frontend Integration**
   - Customer portal: `/customer/statements` (date filter, summary cards, running balance table, CSV download) and `/customer/payment-intents` (explicit provider-pending notice, intent creation, cancel action).
   - Operations portal: `/operations/transactions` (`finance_admin`-only Refund and Reverse buttons with confirmation dialogs) and `/operations/adjustments` (refund & reversal audit tables).

---

## 4. Verification & Evidence

- **Backend Integration Suite (`apps/backend/tests/assessment02.integration.test.ts`):** Verifies accounts/wallets ownership (`403`), beneficiaries/disputes detail routes, payment intents lifecycle/idempotency/no-wallet-credit, `finance_admin`-only refunds/reversals, partial/excess refund guards, insufficient-recipient-balance rollback, global `SUM(debit) = SUM(credit)` ledger invariant, running-balance statements, CSV formula neutralization, `400 INVALID_JSON` with valid `requestId`, and OpenAPI paths against isolated `TEST_DATABASE_URL` (`127.0.0.1:5433`).
- **Frontend Unit Tests:** Added Vitest + RTL tests for `customer/statements`, `customer/payment-intents`, and `operations/transactions` RBAC confirmation dialogs.
- **Playwright E2E Suite:** Added `tests/e2e/assessment02-apis.spec.ts` alongside `tests/e2e/customer-transfer.spec.ts` on isolated test servers (`http://localhost:3050`, `http://localhost:5050`, `TEST_DATABASE_URL`).
- **Evidence Directory:** [docs/evidence/assessment-02/](../evidence/assessment-02/)
  - [openapi.json](../evidence/assessment-02/openapi.json)
  - [swagger-openapi.png](../evidence/assessment-02/swagger-openapi.png)
  - [customer-statements.png](../evidence/assessment-02/customer-statements.png)
  - [customer-payment-intents.png](../evidence/assessment-02/customer-payment-intents.png)
  - [finance-admin-refund-dialog.png](../evidence/assessment-02/finance-admin-refund-dialog.png)
  - [operations-adjustments.png](../evidence/assessment-02/operations-adjustments.png)

---

## 5. Known Limitations (Intentional Scope Boundaries)
- Payment intents remain in `pending` state (`provider: stripe_sandbox_pending`) with no simulated wallet credit until webhook & provider settlement handling is built in **Assessment 08**.
- Multi-currency FX, external bank payouts, and automated scheduled settlements are out of scope for Assessment 02.
