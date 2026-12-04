# Assessment 08 — Payment and Notification Integrations

## Objective
Integrate **Razorpay Test Mode** (`PAYMENT_PROVIDER=razorpay`, `RAZORPAY_KEY_ID` `rzp_test_*`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) as the active simulated INR top-up gateway alongside optional legacy Stripe webhook support, raw-body HMAC-SHA256 webhook signature verification, event deduplication (`fincore.webhook_events`), atomic double-entry wallet credits (`SYSTEM_SANDBOX_TOPUP`), provider reconciliation (`/api/v1/payment-intents/reconcile`), and BullMQ asynchronous email/SMS sandbox workers (`Mailtrap` Sandbox & `Twilio` Trial).

## Required Flow & Safety Guarantees
- Customer creates top-up intent (`POST /api/v1/payment-intents`) -> server creates Razorpay Test Order (`POST https://api.razorpay.com/v1/orders`) -> customer completes Razorpay Test Checkout -> backend verifies HMAC-SHA256 (`order_id|payment_id`) **and** queries Razorpay API (`GET /v1/payments/:id`) to assert `status === 'captured'`, exact integer `amount === intent.amount_paise`, `order_id`, and `INR` currency (`POST /api/v1/payment-intents/:id/razorpay/verify`).
- Frontend checkout success alone NEVER credits a wallet.
- Raw-body Razorpay webhook (`POST /api/v1/webhooks/razorpay`) verifies `x-razorpay-signature` over raw `Buffer`, deduplicates `(provider='razorpay_test', event_id)` with `ON CONFLICT DO NOTHING`, and handles retries/failures without double-crediting. If `RAZORPAY_WEBHOOK_SECRET` is unset, unsigned/unverifiable webhooks are rejected with `503 WEBHOOK_SECRET_NOT_CONFIGURED`.
- Live payment keys (`rzp_live_*`, `sk_live_*`, `rk_live_*`) are strictly rejected at environment validation and runtime.
- Transfers, sandbox top-ups, refunds, and reversals enqueue non-blocking post-commit BullMQ email notifications (`attempts: 3`, exponential backoff `5000ms`); failed deliveries never roll back or repeat financial transactions.

## Actual Sandbox vs Mocked Verification
- **Live External Sandbox Verification (`docs/evidence/assessment-08/live-sandbox-verification.txt`):**
  - **Razorpay Test API:** Authenticated `GET /v1/orders` (HTTP 200) and created real Test Mode order `order_U7vpmDXXNSsjFQ` (`50000` paise INR, `status: created`, `isTestMode: true`).
  - **Mailtrap Email Sandbox (Inbox `5072060`):** Verified end-to-end Redis + BullMQ delivery via `sandbox.api.mailtrap.io` (`status: sent`, `provider_message_id: "5850381100"`), plus idempotent duplicate skip and rate-limit error logging (`notification_jobs`).
  - **Twilio Trial Account:** Account API authenticated cleanly (HTTP 200, `type: Trial`, `0` verified outgoing caller IDs). Adapter requires verified `TWILIO_TEST_RECIPIENT` and safely returns `sandbox_skipped` rather than sending SMS to arbitrary phone numbers.
- **Mocked Automated CI Suite (`apps/backend/tests/assessment08.integration.test.ts`):**
  - External HTTP calls to `api.razorpay.com` and `sandbox.api.mailtrap.io` are mocked via `vi.stubGlobal("fetch", ...)` in CI so isolated tests never depend on private cloud credentials.
- **Remaining User Action:** Configure `RAZORPAY_WEBHOOK_SECRET` in both Razorpay Dashboard (`https://<public-url>/api/v1/webhooks/razorpay` for `payment.captured`, `payment.failed`, `order.paid`) and `apps/backend/.env` when testing remote webhooks over a tunnel (e.g. Cloudflare Tunnel / ngrok), and configure `TWILIO_TEST_RECIPIENT` with a Twilio-verified number if live Trial SMS testing is desired.
