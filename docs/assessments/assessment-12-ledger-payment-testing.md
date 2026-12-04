# Assessment 12 — Ledger and Payment Testing

## Objective
Verify insufficient funds, duplicate transfer requests, concurrent transfers, full/partial refunds, reversals, over-refund/reversal limits, duplicate webhooks, invalid webhook signatures, rounding boundaries, failed settlements, hold lifecycle, unauthorized access, unbalanced posting rejection, rollback, reconciliation, and notification worker safety.

## Test Suites (All Destructive Tests Isolated to `TEST_DATABASE_URL`)
- Backend: [health.test.ts](../../apps/backend/tests/health.test.ts), [database.test.ts](../../apps/backend/tests/database.test.ts), [assessment01.integration.test.ts](../../apps/backend/tests/assessment01.integration.test.ts), [assessment02.integration.test.ts](../../apps/backend/tests/assessment02.integration.test.ts), [assessment03.integration.test.ts](../../apps/backend/tests/assessment03.integration.test.ts), [assessment04.integration.test.ts](../../apps/backend/tests/assessment04.integration.test.ts), [assessment08.integration.test.ts](../../apps/backend/tests/assessment08.integration.test.ts), [assessment15.incidents.test.ts](../../apps/backend/tests/assessment15.incidents.test.ts).
- Python Analytics: [test_health.py](../../apps/analytics/tests/test_health.py), [test_calculations_and_risk.py](../../apps/analytics/tests/test_calculations_and_risk.py).
- Frontend & E2E: Vitest + RTL tests across portals plus [customer-transfer.spec.ts](../../tests/e2e/customer-transfer.spec.ts) & [assessment02-apis.spec.ts](../../tests/e2e/assessment02-apis.spec.ts).
