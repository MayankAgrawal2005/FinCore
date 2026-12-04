# Assessment 08 — Payment and Notification Integrations

## Objective
Integrate sandbox payment processing (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`), raw-body HMAC-SHA256 webhook signature verification, event deduplication (`fincore.webhook_events`), atomic double-entry wallet credits (`SYSTEM_SANDBOX_TOPUP`), provider reconciliation (`/api/v1/payment-intents/reconcile`), and BullMQ asynchronous email/SMS sandbox notification workers (`Mailtrap` / `Twilio` test adapters, scheduled overdue hold expiration).

## Required Flow & Safety Guarantees
- Customer creates payment intent -> sandbox payment -> raw-body signed webhook (`POST /api/v1/webhooks/stripe`) verified via `crypto.timingSafeEqual` -> unique `(provider, event_id)` deduplication -> atomic balanced `funding` ledger entries & wallet credit -> post-commit non-blocking BullMQ enqueue (`worker.ts`).
- Live Stripe keys (`sk_live_`, `rk_live_`) are rejected at environment validation. Failed notification delivery never rolls back or re-credits a committed payment.

## Credential Status & Verification
- Adapters, BullMQ worker, raw-body webhook signature verification, duplicate delivery protection, and `sandbox_skipped` fallback behavior are locally verified in [assessment08.integration.test.ts](../../apps/backend/tests/assessment08.integration.test.ts) using migration `006_assessment_08_payments_notifications.sql`.
- **External Credentials Pending:** Live test-mode delivery against remote Mailtrap, Twilio, and Stripe CLI awaits `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MAILTRAP_API_TOKEN`, `MAILTRAP_INBOX_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` in `apps/backend/.env`.
