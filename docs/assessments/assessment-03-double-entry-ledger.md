# Assessment 03 — Double-Entry Ledger Database

## 1. Objective
Design and strengthen the FinCore PostgreSQL schema (`fincore`) covering accounts, immutable double-entry ledger entries, transactions, holds, internal settlements, and append-only audit logs with database-enforced precision, valid foreign keys, lifecycle state checks, and ledger balance invariants.

**Educational Scope Notice:** All monetary figures represent simulated INR (`paise` stored as `BIGINT`). Internal settlements track simulated lifecycle state (`internal_simulated` channel) without claiming external bank/provider settlement.

---

## 2. Database Design & Entity-Relationship Diagram

Built cumulatively across three incremental migrations:
- [001_assessment_01_core_schema.sql](../../database/migrations/001_assessment_01_core_schema.sql) — `users`, `customer_profiles`, `accounts`, `wallets`, `beneficiaries`, `transactions`, `ledger_entries`, `disputes`, `audit_logs`, deferred balanced-posting trigger `trg_ledger_entries_balanced`, and ledger immutability trigger `trg_ledger_entries_immutable`.
- [002_assessment_02_financial_apis.sql](../../database/migrations/002_assessment_02_financial_apis.sql) — expanded `transactions` (`funding|transfer|refund|reversal`, `related_transaction_id`), `payment_intents`, `refunds`, and `reversals`.
- [003_assessment_03_double_entry_ledger.sql](../../database/migrations/003_assessment_03_double_entry_ledger.sql) — added `accounts.held_balance_paise` + negative available-balance constraints, `holds`, `settlements`, and audit-log immutability trigger `trg_audit_logs_immutable`.

```mermaid
erDiagram
    USERS ||--o{ CUSTOMER_PROFILES : "has profile"
    USERS ||--o| WALLETS : "owns"
    ACCOUNTS ||--|| WALLETS : "backs"
    USERS ||--o{ BENEFICIARIES : "saves"
    WALLETS ||--o{ BENEFICIARIES : "targets"
    USERS ||--o{ TRANSACTIONS : "initiates"
    WALLETS ||--o{ TRANSACTIONS : "source or destination"
    TRANSACTIONS ||--|{ LEDGER_ENTRIES : "posts balanced rows"
    ACCOUNTS ||--o{ LEDGER_ENTRIES : "records debit or credit"
    ACCOUNTS ||--o{ HOLDS : "reserves available funds"
    WALLETS ||--o{ HOLDS : "holds balance"
    TRANSACTIONS ||--o| HOLDS : "captured via"
    TRANSACTIONS ||--o| SETTLEMENTS : "tracked by"
    ACCOUNTS ||--o{ SETTLEMENTS : "source and destination"
    TRANSACTIONS ||--o{ REFUNDS : "compensated by"
    TRANSACTIONS ||--o| REVERSALS : "reversed by"
    TRANSACTIONS ||--o{ DISPUTES : "disputed via"
    USERS ||--o{ AUDIT_LOGS : "audited as"
```

---

## 3. Financial Precision & Ledger Invariants

1. **Exact Minor-Unit Precision:** All amounts (`amount_paise`, `balance_paise`, `held_balance_paise`) use PostgreSQL `BIGINT` (`1 INR = 100 paise`, `currency CHAR(3) = 'INR'`) and TypeScript `BigInt` / decimal string serialization (`parsePositivePaise`), preventing binary floating-point rounding drift.
2. **Deferred Balanced-Posting Enforcement:** `trg_ledger_entries_balanced` (`DEFERRABLE INITIALLY DEFERRED` after `INSERT` on `fincore.ledger_entries`) verifies every transaction posts at least 2 entries with `SUM(debit) = SUM(credit)` before PostgreSQL permits `COMMIT`.
3. **Immutable Financial Records:**
   - `trg_ledger_entries_immutable` (`BEFORE UPDATE OR DELETE ON fincore.ledger_entries`) blocks modification or deletion of posted ledger rows. Corrections occur exclusively via compensating `refund` or `reversal` transactions.
   - `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE ON fincore.audit_logs`) guarantees audit trails are strictly append-only.
4. **Negative Available Balance Prevention:**
   - `fincore.accounts` enforces `chk_customer_wallet_non_negative` (`balance_paise >= 0`), `chk_accounts_held_non_negative` (`held_balance_paise >= 0`), and `chk_customer_wallet_available_non_negative` (`balance_paise - held_balance_paise >= 0`).
5. **Concurrency & Deadlock Avoidance:**
   - Transfers (`executeTransfer`), refunds (`executeRefund`), reversals (`executeReversal`), holds (`createHold`, `captureHold`, `releaseHold`, `expireHold`), and settlements (`createSettlement`, `transitionSettlement`) execute within `withTransaction`, lock participating `fincore.accounts` rows in deterministic `ORDER BY id ASC FOR UPDATE` order, and check `available = balance_paise - held_balance_paise` after locks.

---

## 4. Hold & Settlement Lifecycles

- **Holds (`fincore.holds` — `/api/v1/holds`):**
  - `active`: Created idempotently after locking `accounts` and checking available balance. Increments `accounts.held_balance_paise` without writing `ledger_entries` or modifying posted `balance_paise`.
  - `released` / `expired`: Transitions `active -> released` or `active -> expired`, decrements `accounts.held_balance_paise`, restores spendable available balance, and appends an audit log entry.
  - `captured`: Atomically decrements `accounts.held_balance_paise`, posts a balanced `transfer` transaction (`transactions` + 2 `ledger_entries`), updates source/destination `balance_paise`, and links `capture_transaction_id`. Duplicate release, capture, or expiry transitions fail with `409 INVALID_HOLD_STATE`.
- **Internal Settlements (`fincore.settlements` — `/api/v1/settlements`):**
  - Tracks simulated settlement state per completed transfer (`transaction_id` unique constraint prevents duplicates): `pending -> processing -> settled | failed`, or `pending -> cancelled`. Discloses `externalProviderSettlement: false` (`settlement_channel = 'internal_simulated'`).
- **Reconciliation (`GET /api/v1/reconciliation`):**
  - Recomputes every account's balance directly from `fincore.ledger_entries` (`credit - debit` for credit-normal accounts, `debit - credit` for debit-normal accounts), verifies `accounts.held_balance_paise` matches active holds sum, and verifies global `SUM(debit) = SUM(credit)`.

---

## 5. Verification Results & Evidence

- **Migration Safety (`003`):** Tested `db:migrate:test` UP -> `db:migrate:test:down` -> `db:migrate:test` UP cleanly on isolated `TEST_DATABASE_URL` (`127.0.0.1:5433`), then applied forward cleanly via `npm run db:migrate` on Supabase (`DATABASE_URL`).
- **Observed Test Run Results:**
  - `npm run db:check:test` -> `SELECT 1 -> 1 (66 ms)`
  - `npm run db:check` -> `SELECT 1 -> 1 (1120 ms)`
  - `npm run lint` -> Passed (frontend + backend ESLint)
  - `npm run typecheck` -> Passed (frontend + backend `tsc --noEmit`)
  - `npm run test:frontend` -> 9 files passed, 13 tests passed
  - `npm run test:backend` -> **5 files passed, 20 tests passed** (includes `assessment03.integration.test.ts`: unbalanced rejection, ledger & audit immutability, invalid amounts/FKs, hold create/release/capture/expire + duplicate protection, concurrent hold+transfer race safety, settlement state machine, and reconciliation)
  - `npm run test:analytics` -> 2 passed (`0.77s`)
  - `npm run build` -> Passed (`@fincore/frontend` 20 routes + `@fincore/backend` `tsc`)
- **Reconciliation & Constraint Snapshot:** Captured in [ledger-verification.json](../evidence/assessment-03/ledger-verification.json):
  - `isBalanced`: `true` (`totalDebitsPaise: "4260000"`, `totalCreditsPaise: "4260000"`)
  - `mismatchCount`: `0` across `4` verified accounts
  - Active `fincore` schema inventory: `105` PostgreSQL constraints (`pg_constraint`) and `3` custom immutability/balance triggers (`trg_ledger_entries_immutable`, `trg_ledger_entries_balanced`, `trg_audit_logs_immutable`).

---

## 6. Known Limitations
- Automatic cron/worker sweep of expired holds and BullMQ-backed retry queues belong to later background-job assessments; currently holds check `expires_at` on capture and expire explicitly via `/api/v1/holds/:id/expire`.
- Settlements track simulated internal state (`internal_simulated`) without external payment-provider webhooks (deferred to Assessment 08).
- Direct SQL `UPDATE`/`DELETE` attempts against `ledger_entries` and `audit_logs` are blocked for all roles at trigger level; dedicated least-privilege PostgreSQL role hardening belongs to deployment assessments.
