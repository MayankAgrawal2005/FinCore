# FinCore — Final RBAC Matrix, Analytics Wiring & Webhook Proxy Verification

Branch: `fix/final-rbac-analytics-and-ui`

## 1. Five-Role Server & Frontend RBAC Matrix

| Capability / Endpoint | Customer | Support Agent | Operations Analyst | Finance Admin | Platform Admin |
|---|---|---|---|---|---|
| Customer Wallet / Transfers / Own Holds / Raise Dispute | Yes | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| `GET /api/v1/operations/overview` | No (`403`) | Support stats | Analyst stats | Finance stats | Platform stats |
| `GET /api/v1/operations/customers` | No (`403`) | Masked balances | Full lookup | Full lookup | No (`403`) |
| `GET /api/v1/operations/transactions` | No (`403`) | Read-only lookup | Monitoring | Full + Actions | No (`403`) |
| `GET /api/v1/operations/disputes` & `dispute-activity` | Own via `/disputes` | Read + Mutate | Read-only | Read-only | No (`403`) |
| `PATCH /api/v1/operations/disputes/:id` | No (`403`) | **Yes** | No (`403`) | No (`403`) | No (`403`) |
| `GET / PATCH /api/v1/operations/risk-alerts` | No (`403`) | No (`403`) | **Yes** | **Yes** | No (`403`) |
| `GET /api/v1/operations/reports` & `/api/v1/reconciliation` | No (`403`) | No (`403`) | **Yes** | **Yes** | No (`403`) |
| `GET /api/v1/operations/audit-logs` (scoped financial) | No (`403`) | No (`403`) | **Yes** | **Yes** | No (`403`) |
| `POST /api/v1/refunds` & `POST /api/v1/transactions/:id/reverse` | No (`403`) | No (`403`) | No (`403`) | **Yes** | No (`403`) |
| Holds (`capture` / `expire` / staff `create`) | Own `create`/`release` | No (`403`) | `GET` only | **Yes** | No (`403`) |
| Settlements (`POST` / `transition`) | No (`403`) | No (`403`) | `GET` only | **Yes** | No (`403`) |
| `/api/v1/calculations/{fee,interest,statement-summary}` | **Yes** | No (`403`) | **Yes** | **Yes** | No (`403`) |
| `/api/v1/calculations/reconcile` | No (`403`) | No (`403`) | **Yes** | **Yes** | No (`403`) |
| `/api/v1/admin/{users,sessions,audit-logs}` | No (`403`) | No (`403`) | No (`403`) | No (`403`) | **Yes** |

### Admin & Session Hardening
- `PATCH /api/v1/admin/users/:id/role` and `PATCH /api/v1/admin/users/:id/status` guard against demoting or disabling the last active `platform_admin` (`400 LAST_ADMIN_PROTECTED`) and self-demotion (`400 SELF_ROLE_DEMOTION`).
- Updating a user's role or disabling an account immediately revokes all active rows in `fincore.refresh_sessions` for that user so stale sessions are rejected (`401`).

## 2. Python FastAPI Analytics Integration
- Express (`/api/v1/calculations/{fee,interest,statement-summary,reconcile}` and `/api/v1/operations/reports`) calls internal FastAPI (`ANALYTICS_SERVICE_URL`) over private local/container networking with `AbortSignal.timeout`.
- Finance Overview provides an interactive Decimal fee and simple-interest simulator (`ROUND_HALF_EVEN`), while `/operations/reports` visualizes daily volume, payment status distribution, funding vs refund/reversal flow, 24h velocity, and FastAPI Decimal ledger cross-checking.

## 3. Razorpay Webhook Reverse Proxy (`scripts/razorpay-webhook-proxy.mjs`)
- Purpose: Exposes **only** `POST /api/v1/webhooks/razorpay` when paired with Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:5055`) during manual Razorpay Test Mode testing.
- Preserves raw body bytes and `x-razorpay-signature` / `x-razorpay-event-id` / `content-type` headers while rejecting all non-matching routes/methods with `404` / `405`.
- Start locally:
  ```powershell
  node scripts/razorpay-webhook-proxy.mjs
  cloudflared tunnel --url http://127.0.0.1:5055
  ```
- Requires `RAZORPAY_WEBHOOK_SECRET` set identically in `apps/backend/.env` and Razorpay Dashboard (no secret values are stored or logged in source).
