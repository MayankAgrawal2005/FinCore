# Assessment 06 — FastAPI Risk Analytics

## Objective
Provide rule-based synthetic risk analytics in FastAPI (`VERY_LARGE_AMOUNT`, `LARGE_AMOUNT`, `VELOCITY_SPIKE`, `REPEATED_FAILURES`, `HIGH_BALANCE_DRAIN_RATIO`, `MANY_RECIPIENTS_24H`) integrated with Express operations monitoring (`fincore.risk_alerts`) and an alert triage UI (`/operations/risk-alerts`).

## Decision-Support Disclaimer
Risk scores (`0–100`) and flags are strictly decision-support indicators on synthetic data. They never constitute proof of fraud, automatically freeze users without review, or mutate ledger balances.

## Verification
- Migration [005_assessment_06_risk_alerts.sql](../../database/migrations/005_assessment_06_risk_alerts.sql) verified up/down/up locally and applied to Supabase.
- Verified in [test_calculations_and_risk.py](../../apps/analytics/tests/test_calculations_and_risk.py) (`pytest`) and [assessment08.integration.test.ts](../../apps/backend/tests/assessment08.integration.test.ts) (high-value transfer alert persistence & analyst triage).
