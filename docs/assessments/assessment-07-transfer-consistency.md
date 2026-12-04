# Assessment 07 — Transfer Consistency Engine

## Objective
Guarantee atomic double-entry transfers, available balance validation (`balance_paise - held_balance_paise >= amount`), actor-scoped idempotency with request fingerprinting, deterministic `ORDER BY id ASC FOR UPDATE` account locking, and safe concurrent execution.

## Why PostgreSQL Transactions & Row-Level Locking
Pessimistic row-level locking (`FOR UPDATE` in ascending UUID order) inside `withTransaction` eliminates lost updates and deadlocks across simultaneous wallet transfers, holds, captures, refunds, and reversals without requiring distributed locks.

## Verification
- Verified across [assessment01.integration.test.ts](../../apps/backend/tests/assessment01.integration.test.ts), [assessment03.integration.test.ts](../../apps/backend/tests/assessment03.integration.test.ts) (concurrent hold vs transfer race), and [assessment08.integration.test.ts](../../apps/backend/tests/assessment08.integration.test.ts) (8-way concurrent burst draining an exact ₹500.00 wallet: 5 succeed, 3 reject `400`, final balance `0`, zero negative balances).
