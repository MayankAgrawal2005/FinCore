# Assessment 05 — Python Financial Calculations

## Objective
Implement exact `decimal.Decimal` fee, interest, statement summary, and ledger reconciliation calculations in FastAPI with explicit rounding policies (`ROUND_HALF_EVEN`, `ROUND_HALF_UP`), Pydantic validation rejecting binary floats, and bounded Express integration.

## Key Modules & Endpoints
- [calculations.py](../../apps/analytics/app/calculations.py) & [main.py](../../apps/analytics/app/main.py): `/api/v1/calculations/fee`, `/api/v1/calculations/interest` (`ACT/365` & `ACT/360`, `simple` & `daily`), `/api/v1/calculations/statement-summary`, and `/api/v1/calculations/reconcile`.
- [calculations.routes.ts](../../apps/backend/src/modules/calculations/calculations.routes.ts): Authenticated Express proxy routes (`/api/v1/calculations/fee`, `/api/v1/calculations/interest`) with bounded `ANALYTICS_TIMEOUT_MS` timeout.

## Verification & Benchmark
- Verified in [test_calculations_and_risk.py](../../apps/analytics/tests/test_calculations_and_risk.py): rounding boundaries (`ROUND_HALF_EVEN` vs `ROUND_HALF_UP`), rejection of binary float rates (`422`), exact integer `paise` outputs, and 500-iteration micro-benchmark (`< 2s`). PostgreSQL remains the sole financial source of truth.
