# Assessment 01 — Financial Customer Frontend

## 1. Official Assessment Objective
> Build responsive customer and operations dashboards for balances, beneficiaries, transfers, transaction history, disputes, and financial reports. Clearly label simulated balances and show transaction states.

All money in FinCore is **simulated INR** (`integer` paise in PostgreSQL, `BigInt` / decimal strings in application code) using synthetic users only.

---

## 2. Implemented Functionality

### Customer Portal (`/customer/*`)
- **Authentication & Registration (`/login`, `/register`):** Customer self-registration (`role = 'customer'`), login, logout, HttpOnly signed JWT session cookie (`fincore_session`), and CSRF token validation (`fincore_csrf` + `x-csrf-token`).
- **Overview (`/customer`):** Personalized welcome, simulated INR wallet balance, completed incoming/outgoing totals, recent transactions, and quick actions.
- **Wallet (`/customer/wallet`):** Wallet code (`FCW-...`), status (`active`), simulated INR currency, current balance, incoming/outgoing totals, and simulated funding notice.
- **Beneficiaries (`/customer/beneficiaries`):** Add saved beneficiaries by active customer wallet code, list saved recipients, and delete beneficiaries (duplicate, self-wallet, and cross-customer access blocked server-side).
- **Send Money (`/customer/send`):** Beneficiary selection, positive INR amount validation (parsed via string/BigInt to paise without floats), optional description, available balance card, two-step **Review & Confirm** flow with per-attempt `idempotencyKey`, and transaction reference result.
- **Transaction History (`/customer/transactions`):** Search (reference/description), status filter (`completed`, `pending`, `failed`), direction filter (`incoming`, `outgoing`), date-range filtering, pagination, and a Transaction Detail dialog displaying balanced double-entry ledger postings.
- **Disputes (`/customer/disputes`):** Submit disputes against eligible wallet transactions and track status (`open`, `in_review`, `resolved`, `rejected`) and operations resolution notes.

### Operations Console (`/operations/*`)
- **Role-Protected Staff Layout:** Strictly restricted to `support_agent`, `operations_analyst`, `finance_admin`, and `platform_admin`; unauthenticated requests redirect to `/login`, and customers receive `403 FORBIDDEN`.
- **Operations Overview (`/operations`):** Real PostgreSQL aggregates for total customers, wallets, transactions, completed/failed counts, completed simulated volume, open/in-review disputes, and recent financial activity.
- **Transaction Monitoring (`/operations/transactions`):** Paginated table with reference search, status filter, and detail modal with data-minimized sender/receiver info.
- **Dispute Management (`/operations/disputes`):** Status filtering and valid-transition updates (`open -> in_review | resolved | rejected`, `in_review -> resolved | rejected`) with resolution notes and audit logging. Resolving a dispute does **not** alter wallet balances or issue automatic refunds.
- **Financial Reports (`/operations/reports`):** Date-range filtering, total simulated volume, funding vs transfer volumes, completed/failed counts, and daily UTC activity breakdown.

---

## 3. Setup, Migration & Seed Instructions

1. Ensure `apps/backend/.env` has `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_ACCESS_SECRET` (32+ chars), and `DEMO_USER_PASSWORD` (8+ chars, local dev/test only).
2. Start Docker dependencies (`fincore-redis` and `fincore-postgres-test`):
   ```powershell
   npm run infra:up
   ```
3. Run migrations and idempotent seed against the isolated local test DB first, then Supabase dev DB:
   ```powershell
   npm run db:migrate:test
   npm run db:seed:test
   npm run db:migrate
   npm run db:seed
   ```
4. Start all services locally:
   ```powershell
   npm run dev
   ```

### Seeded Synthetic Demo Accounts
Passwords are read from `DEMO_USER_PASSWORD` (or generated locally at seed time without committing secrets):
- Customer 1: `aarav.customer@fincore.demo` (Wallet `FCW-100001`, simulated opening funding ₹25,000.00)
- Customer 2: `priya.customer@fincore.demo` (Wallet `FCW-100002`, simulated opening funding ₹15,000.00)
- Support Agent: `support.agent@fincore.demo`
- Operations Analyst: `ops.analyst@fincore.demo`
- Finance Admin: `finance.admin@fincore.demo`
- Platform Admin: `platform.admin@fincore.demo`

---

## 4. Architecture & Design Decisions

### Frontend Routes
- Public: `/`, `/status`, `/login`, `/register`
- Customer: `/customer`, `/customer/wallet`, `/customer/beneficiaries`, `/customer/send`, `/customer/transactions`, `/customer/disputes`
- Operations: `/operations`, `/operations/transactions`, `/operations/disputes`, `/operations/reports`

### Supporting API Endpoints (`/api/v1`)
- Auth: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- Customer: `GET /customer/profile`, `GET /wallets/me`, `GET/POST /beneficiaries`, `DELETE /beneficiaries/:id`, `POST /transfers`, `GET /transactions`, `GET /transactions/:id`, `GET/POST /disputes`
- Operations: `GET /operations/overview`, `GET /operations/transactions`, `GET /operations/disputes`, `PATCH /operations/disputes/:id`, `GET /operations/reports`

### Database Design & Transfer Safety
- All domain tables live in dedicated schema `fincore` (`users`, `customer_profiles`, `accounts`, `wallets`, `beneficiaries`, `transactions`, `ledger_entries`, `disputes`, `audit_logs`) so finance tables are not exposed through the public Supabase Data API.
- **Double-entry accounting:** `customer_wallet` accounts carry `normal_balance = 'credit'`; `system_funding` carries `normal_balance = 'debit'`. Seeded opening balances debit `SYSTEM_SIMULATED_FUNDING` and credit customer wallets. Transfers debit sender and credit receiver equally.
- **Database invariants:** PostgreSQL triggers enforce `ledger_entries` immutability (`BEFORE UPDATE OR DELETE`) and deferred balanced posting (`AFTER INSERT ... DEFERRABLE INITIALLY DEFERRED` requiring `SUM(debits) = SUM(credits)` and >= 2 entries per transaction).
- **Atomic transfers:** `executeTransfer` runs in one PostgreSQL transaction, locks involved `fincore.accounts` rows in deterministic UUID order (`ORDER BY id ASC FOR UPDATE`), checks available balance after acquiring locks, enforces actor-scoped `idempotency_key` + `request_fingerprint` uniqueness, and rolls back on any error.

### Authentication Scope (Assessment 01 vs Assessment 04)
- **Implemented now:** `bcrypt` password hashing, signed expiring JWT in `HttpOnly` cookie (`fincore_session`), double-submit CSRF verification (`fincore_csrf` + `x-csrf-token`), server-side role & ownership checks, and auth audit logs.
- **Reserved for Assessment 04:** Refresh-token rotation/revocation tables, simulated MFA, sensitive-action reauthentication, and full RBAC policy matrix.

---

## 5. Verification & Evidence

### Automated Tests
- **Frontend (`npm run test:frontend`):** 6 files, 9 passed (Vitest + React Testing Library).
- **Backend (`npm run test:backend` against isolated `TEST_DATABASE_URL`):** 3 files, 11 passed (`health.test.ts`, `database.test.ts`, `assessment01.integration.test.ts` covering registration, hashing, ownership, CSRF, beneficiaries, atomic transfers, insufficient funds rollback, idempotency replay/conflict, ledger balance/immutability triggers, disputes, and staff RBAC).
- **Analytics (`npm run test:analytics`):** 1 file, 2 passed (`pytest`).
- **Playwright E2E (`npm run test:e2e`):** 1 passed (`tests/e2e/customer-transfer.spec.ts`: Login -> Wallet -> Beneficiary -> Transfer -> Transaction History).

### Evidence Screenshots (`docs/evidence/assessment-01/`)
- `01-login-desktop.png`
- `02-customer-overview-desktop.png`
- `03-customer-overview-mobile.png`
- `04-customer-wallet.png`
- `05-customer-beneficiaries.png`
- `06-customer-send-success.png`
- `07-customer-send-insufficient-error.png`
- `08-customer-transactions.png`
- `09-customer-disputes.png`
- `10-receiver-wallet-updated.png`
- `11-operations-overview-desktop.png`
- `12-operations-overview-mobile.png`
- `13-operations-disputes.png`
- `14-operations-reports.png`

---

## 6. Known Limitations & Reserved Scope
- Simulated INR balances only; no real payments or live KYC.
- Full payment intent / refund / reversal APIs (Assessments 02 & 08), full ledger holds/settlements (Assessment 03), refresh-token revocation & MFA (Assessment 04), FastAPI Decimal calculations & risk scoring (Assessments 05 & 06), and production containerization/deployment (Assessments 09 & 14) remain reserved for their respective assessments.
