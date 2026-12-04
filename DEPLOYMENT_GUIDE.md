# FinCore — Zero-Cost Cloud Deployment Guide & Readiness Audit

**Scope:** Educational & simulated financial platform deployment guide using **100% free hosting tiers** with simulated INR balances, test-mode payments, and synthetic users only. No real money, live payment keys, real banking credentials, or real KYC data are permitted.

---

## 1. Deployment Architecture

Because FinCore is a multi-runtime application (Next.js frontend, Node.js/Express Core API, BullMQ worker, Python FastAPI analytics service, PostgreSQL, and Redis), deploying across **Vercel**, **Render (Free Tier)**, **Render Key Value (Free)**, and **Supabase (Free)** requires preserving private service boundaries and same-origin authentication cookies without paid private-network or background-worker add-ons.

```text
Browser (HTTPS)
  │
  ▼
Vercel — Next.js App Router (https://<app>.vercel.app)
  ├── UI Pages (/customer/*, /operations/*, /login, /register)
  └── Same-Origin Rewrites (next.config.ts -> BACKEND_INTERNAL_URL)
        /api/:path*, /ready, /health
          │
          ▼ (HTTPS over public Render ingress, non-cacheable)
Render Free Docker Web Service (https://<service>.onrender.com)
  ├── scripts/render-start.mjs (process supervisor, SIGTERM/SIGINT graceful shutdown)
  │     ├── Express Core API      (0.0.0.0:$PORT, public HTTP entrypoint)
  │     ├── FastAPI Analytics     (127.0.0.1:8000, strictly private loopback)
  │     └── BullMQ Worker         (child process: notifications, hold expiration, PG recovery)
  │
  ├──► Render Free Key Value (redis://<internal-id>:6379, maxmemoryPolicy=noeviction)
  ├──► Supabase PostgreSQL   (Session Pooler port 5432, verify-full + /etc/secrets/supabase-ca.crt)
  └──► External Sandboxes    (Razorpay Test Mode / Mailtrap Sandbox / Twilio Trial)

Direct Webhook Ingress:
Razorpay Test Dashboard ──POST raw JSON + x-razorpay-signature──► https://<service>.onrender.com/api/v1/webhooks/razorpay
```

### Why One Supervised Render Docker Web Service Is Recommended for Free Tier
Render's free plan provides **512 MB RAM**, **< 1 CPU (0.1 CPU)**, sleeps after **15 minutes** of inactivity (~30–60s cold start), and includes **no free Background Worker** or **Private Service** tier.
- Deploying Express, FastAPI, and the BullMQ worker inside a single container (`Dockerfile.render` + `scripts/render-start.mjs`, measured image size `547 MB` and live multi-process container RAM `128.3 MiB` vs Render's `512 MB` free limit):
  - **Keeps FastAPI private:** Uvicorn binds strictly to `127.0.0.1:8000` inside the container with zero public `.onrender.com` URL.
  - **Eliminates paid worker cost:** The BullMQ worker runs as a managed child process at `$0/month` whenever the web service is awake.
  - **Prevents multi-service cold-start cascades:** All three processes boot together, and Express polls `http://127.0.0.1:8000/health` at sub-millisecond loopback latency.
  - **Isolates Redis failures:** If Redis temporarily disconnects or the BullMQ worker exits, `render-start.mjs` keeps Express online and restarts only the worker with backoff. Meanwhile, Express financial endpoints commit strictly to PostgreSQL and degrade notification queueing cleanly without rolling back ledger postings.
  - **Auto-recovers missed jobs on wakeup:** Every wakeup + 60-second tick runs both `expireOverdueHolds()` and `recoverPendingNotifications()` against authoritative PostgreSQL tables.

### Alternative Architecture (Separate Services) & Limitations
Running **two separate Render Free Web Services** (one for Express, one for FastAPI) and omitting the BullMQ worker is **not recommended**:
1. Render Free Web Services always expose a public HTTPS endpoint, exposing FastAPI publicly unless you purchase a Private Service.
2. Express calls FastAPI synchronously (`ANALYTICS_TIMEOUT_MS`), so a sleeping FastAPI free instance triggers `503`/`502` timeouts while waking.
3. No always-running worker process would consume BullMQ jobs or run scheduled `expireOverdueHolds()`.

---

## 2. Exact Render Configuration

| Setting | Value |
|---|---|
| **Service Type** | Web Service |
| **Git Repository** | `https://github.com/MayankAgrawal2005/FinCore` |
| **Deployment Branch** | `main` (after reviewing & merging the readiness PR) |
| **Language / Runtime** | Docker |
| **Root Directory** | *(leave blank — repository root `.`)* |
| **Dockerfile Path** | `Dockerfile.render` |
| **Docker Build Context** | `.` *(repository root)* |
| **Instance Type** | Free (`512 MB RAM`, `0.1 CPU`) |
| **Start Command** | *(leave blank — uses `CMD ["node", "scripts/render-start.mjs"]` in `Dockerfile.render`)* |
| **Health Check Path** | `/health` |
| **Shell / Pre-Deploy** | Not supported on Render Free plan — run migrations & initial seeding from local Windows PowerShell (Section 6) |
| **Secret File** | Path `/etc/secrets/supabase-ca.crt` -> paste contents of local `certs/prod-ca-2021.crt` |
| **Dependencies** | Supabase PostgreSQL + Render Key Value Free instance (provisioned first) |

`Dockerfile.render` uses `node:22-bookworm-slim` + Debian Bookworm `python3` (Python 3.11) to compile `@fincore/backend`, prune devDependencies, install `apps/analytics/requirements.txt` into `/app/apps/analytics/.venv`, and run as the non-root `node` user. Express binds explicitly to `0.0.0.0` on Render's injected `PORT` (`10000` default).

---

## 3. Exact Vercel Configuration

| Setting | Value |
|---|---|
| **Framework Preset** | Next.js |
| **Git Repository** | `https://github.com/MayankAgrawal2005/FinCore` |
| **Production Branch** | `main` (after PR merge) |
| **Root Directory** | `apps/frontend` |
| **Install Command** | *(override)* `cd ../.. && npm ci --include-workspace-root` |
| **Build Command** | *(override)* `cd ../.. && npm run build --workspace=@fincore/frontend` |
| **Output Directory** | `.next` *(default)* |
| **Node.js Version** | `22.x` |
| **Rewrites / Security Headers** | Configured in `apps/frontend/next.config.ts` via server-only `BACKEND_INTERNAL_URL` |

**Why root-relative workspace install/build commands are required:** Vercel uses the single root `package-lock.json` and npm workspace hoisting (`../../node_modules`). Do **not** generate a separate `apps/frontend/package-lock.json`.

---

## 4. Complete Redacted Environment Variable Matrix

All secrets below show placeholders/formats only. Generate fresh production secrets using `openssl rand -hex 32` for JWT secrets; do not reuse local dev strings.

### A. Vercel Frontend Dashboard

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `BACKEND_INTERNAL_URL` | Server-side rewrite target in `next.config.ts` (Build & Runtime) | **Required** | `https://fincore-api.onrender.com` | *(optional / blank)* | `https://<service>.onrender.com` | Private (Server-only; never `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_API_URL` | Client base URL override | Optional | `""` *(or unset)* | `http://localhost:5000` | `""` *(empty = same-origin proxy)* | Public |
| `NEXT_PUBLIC_APP_ENV` | Display environment label | Optional | `production` | `development` | `production` | Public |

### B. Render Express Backend (Shared Container Env)

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `NODE_ENV` | Activates production validation, TLS cookies, and `trust proxy` | **Required** | `production` | `development` | `production` | Public |
| `PORT` | Render HTTP listening port | **Auto (Render)** | `10000` | `5000` | Render auto-injected (`10000`) | Public |
| `TRUST_PROXY` | Reverse-proxy hop count for `req.ip` & rate limiting | Optional | `1` | *(unset)* | `1` | Public |
| `FRONTEND_URL` | Exact allowed CORS origin for browser requests | **Required** | `https://fincore.vercel.app` | `http://localhost:3000` | `https://<app>.vercel.app` | Public |
| `CORS_ALLOWED_ORIGINS` | Additional exact comma-separated origins (wildcard `*` rejected) | Optional | `https://fincore-git-main.vercel.app` | *(unset)* | Comma-separated HTTPS URLs | Public |
| `BACKEND_URL` | Canonical backend URL metadata | Optional | `https://fincore-api.onrender.com` | `http://localhost:5000` | `https://<service>.onrender.com` | Public |
| `ANALYTICS_SERVICE_URL` | Internal FastAPI base URL | Optional | `http://127.0.0.1:8000` | `http://localhost:8000` | `http://127.0.0.1:8000` | Public |
| `ANALYTICS_TIMEOUT_MS` | HTTP timeout from Express to FastAPI (ms) | Optional | `5000` | `3000` | `5000` | Public |
| `JWT_ACCESS_SECRET` | Access JWT signing secret (`>= 32 chars`, generate separately) | **Required** | `<64-hex-char-random-secret>` | `<local-32+-char-secret>` | `openssl rand -hex 32` | **Secret** |
| `JWT_REFRESH_SECRET` | Refresh secret (`>= 32 chars`, distinct, generate separately) | **Required** | `<64-hex-char-random-secret>` | `<local-32+-char-secret>` | `openssl rand -hex 32` | **Secret** |
| `JWT_ACCESS_EXPIRES_IN` | Access token lifetime | Optional | `1h` | `1h` | `1h` | Public |
| `LOG_LEVEL` | Pino log verbosity (`fatal`..`silent`) | Optional | `info` | `info` | `info` | Public |

### C. FastAPI Analytics Service (Loopback Subprocess inside Render Container)

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `APP_ENV` | FastAPI environment label in `/health` and `/ready` | Optional | `production` | `development` | `production` | Public |
| `ANALYTICS_PORT` | Supervisor port for private Uvicorn bind on `127.0.0.1` | Optional | `8000` | `8000` | `8000` | Public |
| `LOG_LEVEL` | Python logging level (`INFO`, `WARNING`) | Optional | `INFO` | `INFO` | `INFO` | Public |
| `BACKEND_URL` | Metadata setting in `apps/analytics/app/config.py` | Optional | `http://127.0.0.1:10000` | `http://localhost:5000` | `https://<service>.onrender.com` | Public |

### D. BullMQ Notification Worker (Subprocess inside Render Container)

Inherits `NODE_ENV`, `DATABASE_URL`, `DATABASE_SSL_MODE`, `DATABASE_SSL_CA_PATH`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MAILTRAP_*`, and `TWILIO_*` from the same Render Web Service environment.

### E. Database & Migrations

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | Supabase Session Pooler connection string | **Required** | `postgresql://postgres.<ref>:<pass>@aws-0-<region>.pooler.supabase.com:5432/postgres` | Supabase URL | Supabase Session Pooler URL | **Secret** |
| `DATABASE_SSL_MODE` | Verified PostgreSQL TLS mode (`disable` forbidden in prod) | **Required** | `verify-full` | `verify-full` | `verify-full` | Public |
| `DATABASE_SSL_CA_PATH` | Supabase root CA PEM path | **Required** | `/etc/secrets/supabase-ca.crt` | `./certs/prod-ca-2021.crt` | `/etc/secrets/supabase-ca.crt` (Render Secret File) | Public path (CA cert) |
| `DEMO_USER_PASSWORD` | Synthetic seed password for CLI seeding (`seed.ts`) only | Seed-time only | `<strong-demo-password>` | Local `.env` only | Passed once via CLI/Shell when seeding | **Secret** |
| `TEST_DATABASE_URL` | Isolated test DB URL (`NODE_ENV=test` only; never set on Render) | Local/CI tests only | *(unset in prod)* | `postgresql://...@localhost:5433/fincore_test` | *(Do not set on Render)* | Secret (if used) |

### F. Redis

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `REDIS_URL` | Redis connection URI (`redis://` or TLS `rediss://`) | **Required** | `redis://red-xxxxxxxxxxxxxxxxxxxx:6379` | `redis://localhost:6379` | Render internal `redis://red-...:6379` or Upstash `rediss://...` | **Secret** |

### G. External Sandbox Integrations (Test Mode Only)

| Variable | Purpose | Req/Opt | Example Placeholder | Local Format | Cloud Format | Visibility |
|---|---|---|---|---|---|---|
| `PAYMENT_PROVIDER` | Active payment adapter (`razorpay`, `stripe`, `none`) | **Required** | `razorpay` | `razorpay` | `razorpay` | Public |
| `RAZORPAY_KEY_ID` | Razorpay Test Key ID (must start with `rzp_test_`) | Optional (for topups) | `rzp_test_XXXXXXXXXXXXXX` | `rzp_test_...` | `rzp_test_...` | Public ID (Test only) |
| `RAZORPAY_KEY_SECRET` | Razorpay Test Key Secret | Optional (for topups) | `<razorpay-test-secret>` | Test key secret | Test key secret | **Secret** |
| `RAZORPAY_WEBHOOK_SECRET` | Raw-body HMAC webhook secret (separate per Render URL) | Optional (for webhooks) | `<render-webhook-secret>` | Local tunnel secret | Separate Render dashboard webhook secret | **Secret** |
| `STRIPE_SECRET_KEY` | Optional Stripe test key (`sk_live_`/`rk_live_` rejected) | Optional (empty) | *(leave blank)* | *(blank)* | *(blank)* | **Secret** |
| `STRIPE_WEBHOOK_SECRET` | Optional Stripe webhook secret | Optional (empty) | *(leave blank)* | *(blank)* | *(blank)* | **Secret** |
| `MAILTRAP_API_TOKEN` | Mailtrap Sandbox API bearer token | Optional (else `sandbox_skipped`) | `<mailtrap-sandbox-token>` | Sandbox token | Sandbox token | **Secret** |
| `MAILTRAP_INBOX_ID` | Mailtrap Sandbox Inbox ID | Optional (else `sandbox_skipped`) | `<inbox-id>` | Sandbox inbox ID | Sandbox inbox ID | Public/Config |
| `MAILTRAP_SENDER_EMAIL` | Sender address on sandbox emails | Optional | `sandbox@fincore.demo` | `sandbox@fincore.demo` | `sandbox@fincore.demo` | Public |
| `TWILIO_ACCOUNT_SID` | Twilio Trial Account SID | Optional (else `sandbox_skipped`) | `ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | Trial SID | Trial SID | **Secret** |
| `TWILIO_AUTH_TOKEN` | Twilio Trial Auth Token | Optional (else `sandbox_skipped`) | `<twilio-auth-token>` | Trial auth token | Trial auth token | **Secret** |
| `TWILIO_FROM_NUMBER` | Twilio sender number / test magic number | Optional | `+15005550006` | `+1...` | `+1...` | Public |
| `TWILIO_TEST_RECIPIENT` | Explicitly authorized verified recipient E.164 number | Optional | `+9198XXXXXXXX` | Verified number or blank | Verified number or blank | **Secret (PII)** |

---

## 5. Redis Setup Instructions (Render Key Value Free vs Upstash)

**Recommendation: Use Render Key Value Free (`25 MB RAM`, `50 connections`, `$0/month`) in the same region as your Render Web Service.**

| Criteria | Render Key Value Free *(Recommended)* | Upstash Redis Free |
|---|---|---|
| **Protocol / TLS** | Internal private TCP (`redis://red-...:6379`) within same Render region | Public TLS required (`rediss://default:<token>@<host>.upstash.io:6379`) |
| **BullMQ Lua & Blocking Commands** | Supported (`EVAL`/`EVALSHA`, `BZPOPMIN`, `BLMOVE`) | Supported |
| **Eviction Policy (`maxmemoryPolicy`)** | Configurable in Render Dashboard — **MUST set to `noeviction`** for BullMQ | Eviction disabled by default (`noeviction`-equivalent) |
| **Free Quota Bottleneck** | **No monthly command cap**; 25 MB volatile RAM (wiped on restart) | **500,000 commands/month** — BullMQ worker background polling can exhaust this within days even while idle |
| **Connection Options in Code** | `buildBullRedisConnection()` enforces `maxRetriesPerRequest: null`, `enableReadyCheck: false`, `enableOfflineQueue: false` (producer), and auto-enables `tls: { rejectUnauthorized: true }` for `rediss:` | Same |

### Persistence & Job Recovery Guarantee
1. **Free Redis is volatile:** Render Key Value Free has no disk persistence (`persistenceMode` is unavailable on free tier).
2. **PostgreSQL remains authoritative:** `enqueueNotificationJob()` persists every job to `fincore.notification_jobs` (`ON CONFLICT (idempotency_key) DO NOTHING`) *before* calling BullMQ with a `2000ms` timeout.
3. **Automatic recovery:** On worker startup (`+5s`) and every `60s`, `recoverPendingNotifications()` atomically claims stale `'queued'` rows (`attempts < 3`, untouched for `>= 30s` using `FOR UPDATE SKIP LOCKED`) and processes them idempotently without duplicate external sends.

**Setup Steps (Render Dashboard):**
1. Click **New -> Key Value**, select **Free (25 MB)** in the exact same region as your Web Service.
2. Under **Maxmemory Policy**, choose **`noeviction`**.
3. Copy the **Internal Redis URL** (`redis://red-xxxx:6379`) into the Web Service `REDIS_URL` variable.

---

## 6. Supabase SSL and Migration Instructions

1. **Connection Mode:** Use **Supabase Session Pooler** (`aws-0-<region>.pooler.supabase.com`, port **`5432`**). Render free web services primarily route IPv4 egress; Supabase's direct `db.<ref>.supabase.co` endpoint is IPv6-only unless the IPv4 add-on is purchased. Session Pooler supports `pg`, `node-pg-migrate`, `FOR UPDATE` row locks, and `BEGIN/COMMIT` transactions over IPv4.
2. **TLS Verification (Zero Bypass):** Keep `DATABASE_SSL_MODE=verify-full`. Download Supabase's Root CA (`prod-ca-2021.crt` already saved locally in gitignored `certs/prod-ca-2021.crt`), create a **Render Secret File** at `/etc/secrets/supabase-ca.crt`, and set `DATABASE_SSL_CA_PATH=/etc/secrets/supabase-ca.crt`.
3. **Database Schema & Environment Isolation:**
   - Do **not** run Vitest/Playwright tests against Supabase (`TEST_DATABASE_URL` stays local Docker port `5433` or ephemeral CI Postgres).
   - FinCore stores all domain tables in the isolated `fincore` schema so Supabase PostgREST (`public` schema) does not auto-expose financial tables. Also ensure Supabase Data API stays restricted or RLS/privileges deny `anon`/`authenticated` Supabase roles access to `fincore.*`.
4. **Migrations & Synthetic Seed Commands (Windows PowerShell — No Render Free Shell):**
   Because Render Free web services do **not** provide interactive Shell access or Pre-Deploy Commands, run migrations and optional initial synthetic seeding from your local Windows PowerShell against your **dedicated deployment Supabase database URL** (keeping your existing local/development `.env` and `TEST_DATABASE_URL` untouched). Never seed real PII or re-run seed reset logic against a live database with existing user data.

   ```powershell
   # 1. Compile backend JS once so database scripts run identically to production
   npm run build --workspace=@fincore/backend

   # 2. Scope target deployment DB strictly to the current PowerShell process
   $env:NODE_ENV = "production"
   $env:DATABASE_URL = "postgresql://postgres.<deploy-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   $env:DATABASE_SSL_MODE = "verify-full"
   $env:DATABASE_SSL_CA_PATH = "./certs/prod-ca-2021.crt"

   # 3. Verify TLS connectivity (SELECT 1) and apply pending migrations idempotently
   node apps/backend/dist/database/check.js
   node apps/backend/dist/database/migrate.js up

   # 4. OPTIONAL — First-time fresh deployment DB only: seed synthetic demo accounts + balances
   $env:DEMO_USER_PASSWORD = "<strong-unique-demo-password>"
   node apps/backend/dist/database/seed.js

   # 5. Clear temporary credentials from the PowerShell session immediately
   Remove-Item Env:DATABASE_URL, Env:DEMO_USER_PASSWORD, Env:NODE_ENV, Env:DATABASE_SSL_MODE, Env:DATABASE_SSL_CA_PATH -ErrorAction SilentlyContinue
   ```

---

## 7. Authentication Deployment Requirements

Cross-domain deployments (`*.vercel.app` + `*.onrender.com`) fail with `SameSite=Lax` / `HttpOnly` / `fincore_csrf` cookies if the browser calls `.onrender.com` directly. FinCore solves this with **same-origin Next.js rewrites**:

- **Cookies (`apps/backend/src/modules/auth/auth.routes.ts`):**
  - `fincore_session`: `HttpOnly`, `SameSite=Lax`, `Secure: true` (`NODE_ENV=production`), `Path=/`, `Max-Age=1h`, no explicit `Domain` (host-only scoped to Vercel origin).
  - `fincore_refresh`: `HttpOnly`, `SameSite=Lax`, `Secure: true`, `Path=/api/v1/auth`, `Max-Age=7d`, rotated with reuse-detection family revocation in `fincore.refresh_sessions`.
  - `fincore_csrf`: `httpOnly: false`, `SameSite=Lax`, `Secure: true`, `Path=/`, readable on the same Vercel origin and sent as `x-csrf-token` on mutating requests.
- **No `localhost` in Vercel Builds:** `resolveApiBaseUrl()` in `apps/frontend/src/lib/api.ts` returns `""` (relative URLs) in production whenever `NEXT_PUBLIC_API_URL` is omitted or `""`.
- **Reverse Proxy & Caching:**
  - Express sets `app.set("trust proxy", 1)` in production so `req.ip` accurately tracks client IPs for rate limiting (`authRateLimit`, `strictMfaRateLimit`) and `refresh_sessions` audit logs.
  - Express and `next.config.ts` emit `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `Vary: Origin, Cookie` on `/api/*` and `/ready`.
  - CORS validates strictly against normalized `FRONTEND_URL` + optional `CORS_ALLOWED_ORIGINS` (wildcard `*` rejected).
- **Simulated MFA:** When `mfa_enabled = TRUE`, `/api/v1/auth/login` issues a 6-digit challenge in `fincore.mfa_challenges` and displays a clearly labelled **simulated** OTP preview in the educational demo UI. Leave default synthetic evaluator accounts (`aarav.customer@fincore.demo`, etc.) with strong unique `DEMO_USER_PASSWORD` shared privately with the evaluator rather than embedding credentials in public source/docs.

---

## 8. Razorpay Webhook Configuration

- **Test Mode Enforcement:** `env.ts` and `payments.service.ts` reject live keys (`RAZORPAY_KEY_ID` must begin with `rzp_test_`; `sk_live_` / `rk_live_` are rejected).
- **Direct Backend Webhook Endpoint:** Configure Razorpay Dashboard **Webhooks** to send **directly to Render** (do **not** route webhooks through Vercel Next.js rewrites, so raw request body bytes remain unaltered):
  ```text
  https://<your-render-service>.onrender.com/api/v1/webhooks/razorpay
  ```
- **Replacing the Cloudflare Quick Tunnel:**
  1. Keep your existing local Cloudflare webhook secret unchanged if needed locally, OR generate a dedicated secret in Razorpay Dashboard for the permanent Render webhook endpoint (`RAZORPAY_WEBHOOK_SECRET` on Render).
  2. Disable/delete the temporary `*.trycloudflare.com` webhook target once the Render webhook URL is verified.
  3. Enable Razorpay Test Mode events (`payment.captured`, `order.paid`, `payment.failed`).
- **Security & Idempotency Preserved:** `express.raw({ type: "application/json", limit: "256kb" })` runs before `express.json()`, verifying `x-razorpay-signature` via timing-safe HMAC-SHA256 and deduplicating `x-razorpay-event-id` / `payload.event.id` via `fincore.webhook_events`.

---

## 9. Notification and Worker Configuration

- **Mailtrap Email Sandbox:** Sends asynchronously via `https://sandbox.api.mailtrap.io/api/send/<MAILTRAP_INBOX_ID>` inside BullMQ worker. Emails are trapped safely in Mailtrap Sandbox (never delivered to real external user inboxes). Free plan sandbox limits total inbox capacity and monthly test emails; missing credentials cleanly log `status = 'sandbox_skipped'`.
- **Twilio Free Trial SMS:** Sends only when `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, **and** an explicitly authorized verified `TWILIO_TEST_RECIPIENT` are all configured. Otherwise SMS logs `status = 'sandbox_skipped'` cleanly without incurring charges or failing financial transactions. Unverified arbitrary customer phone numbers will not receive real SMS messages on a free trial.
- **Retry & Financial Decoupling:** BullMQ retries up to `3` attempts with `5000ms` exponential backoff. Notification failures or Redis downtime never fail commits on transfers, refunds, reversals, or webhook settlements.

---

## 10. Free-Tier Limitations

1. **Render Cold Starts:** After 15 minutes idle, the Render Web Service sleeps; the first request takes ~30–60s to start Uvicorn + Express + Worker (browser requests or Razorpay webhooks arriving during cold wake may see a transient initial delay; Razorpay retries failed webhooks automatically).
2. **Render Compute/Memory Ceiling:** `512 MB RAM`, `0.1 CPU`. Concurrent heavy builds or large Playwright runs should not run inside the container; verified live under `docker run --memory=512m` running Uvicorn (`127.0.0.1:8000`) + Express (`0.0.0.0:10000`) + BullMQ worker at **`127.1 MiB / 512 MiB` (`24.83%`)**, leaving ~385 MiB headroom.
3. **Volatile Redis (Render Key Value Free):** Restarts clear Redis queue state; PostgreSQL `recoverPendingNotifications()` catches up pending emails/SMS on boot/60s ticks while idle intervals pause during sleep.
4. **Dynamic Preview Origins:** Default `FRONTEND_URL` allows your main `https://<app>.vercel.app` domain. Add preview URLs explicitly to `CORS_ALLOWED_ORIGINS` only if testing temporary Vercel preview branches.
5. **External Sandbox Limits:** Simulated INR only; Mailtrap inbox cap; Twilio trial verified-number restriction; Render free `.onrender.com` shared domain (no custom apex domain required).

---

## 11. Exact Deployment Order

1. **Verify Supabase PostgreSQL:** Ensure `fincore` schema migrations (`001`–`006`) are up-to-date and extract your **Session Pooler** URL (port `5432`) and `certs/prod-ca-2021.crt`.
2. **Create Render Key Value Free:** Same region as planned Web Service; set `maxmemoryPolicy` = **`noeviction`**; copy Internal Redis URL.
3. **Create Render Docker Web Service:** Point to `Dockerfile.render` (branch `main`), add Secret File `/etc/secrets/supabase-ca.crt`, configure Section 4B/4E/4F/4G environment variables (temporarily set `FRONTEND_URL=https://localhost:3000` or your planned Vercel URL), and deploy. Verify `https://<service>.onrender.com/ready` returns `200`.
4. **Create Vercel Project:** Root Directory `apps/frontend`, install/build overrides from Section 3, set `BACKEND_INTERNAL_URL=https://<service>.onrender.com` and `NEXT_PUBLIC_API_URL=""`, and deploy.
5. **Finalize CORS & Razorpay Webhook:** Update `FRONTEND_URL=https://<your-app>.vercel.app` on Render (triggers clean redeploy). Add `https://<service>.onrender.com/api/v1/webhooks/razorpay` in Razorpay Test Dashboard and set `RAZORPAY_WEBHOOK_SECRET` on Render.
6. **Execute Post-Deployment Checklist (Section 12).**

---

## 12. Post-Deployment Verification Checklist

- [ ] `GET https://<render>.onrender.com/health` returns `200` (`status: "ok"`).
- [ ] `GET https://<render>.onrender.com/ready` returns `200` (`postgres: ok`, `redis: ok`, `analytics: ok`).
- [ ] `GET https://<vercel>.vercel.app/ready` proxies through Next.js rewrites and returns `200`.
- [ ] Browser DevTools on `https://<vercel>.vercel.app` shows zero `localhost` network requests and `Cache-Control: no-store...private` on `/api/*`.
- [ ] Customer login sets `fincore_session` (`HttpOnly`, `Secure`), `fincore_refresh` (`HttpOnly`, `Secure`, `Path=/api/v1/auth`), and `fincore_csrf` (`Secure`) cleanly under Vercel origin.
- [ ] Refresh session (`POST /api/v1/auth/refresh`), MFA toggle/challenge, transfer with `INSUFFICIENT_FUNDS`/hold enforcement, and logout all work over HTTPS.
- [ ] Five RBAC roles (`customer`, `support_agent`, `operations_analyst`, `finance_admin`, `platform_admin`) enforce server-side access boundaries (`403 FORBIDDEN` on cross-role API attempts).
- [ ] Razorpay Test Mode top-up order + webhook replay test (`payment.captured`) succeeds once and deduplicates retries without double credit.
- [ ] `GET /api/v1/reconciliation` (Finance Admin / Operations Analyst) returns `isBalanced: true`, `mismatchCount: 0`.
- [ ] BullMQ worker logs confirm Mailtrap email delivery (`sent` or safe `sandbox_skipped`).

---

## 13. Backup and Rollback Instructions

### Encrypted Manual Backup & Isolated Restore Drill (Linux / Supabase)
*(Replace placeholders and never commit dumps or passphrases to Git.)*
```bash
# 1. Dump fincore schema from Supabase Session Pooler over verified TLS
PGSSLMODE=verify-full PGSSLROOTCERT=/etc/secrets/supabase-ca.crt \
  pg_dump "$DATABASE_URL" -n fincore -f fincore_backup.sql

# 2. Encrypt dump with AES-256-CBC + PBKDF2 and record SHA-256
openssl enc -aes-256-cbc -pbkdf2 -salt -in fincore_backup.sql -out fincore_backup.sql.enc
sha256sum fincore_backup.sql.enc > fincore_backup.sql.enc.sha256
shred -u fincore_backup.sql 2>/dev/null || rm -f fincore_backup.sql

# 3. Decrypt & restore into an ISOLATED staging/drill database (never overwrite live DB blindly)
openssl enc -d -aes-256-cbc -pbkdf2 -in fincore_backup.sql.enc -out fincore_restore.sql
psql "$DRILL_DATABASE_URL" -v ON_ERROR_STOP=1 -f fincore_restore.sql
```
*(Local Windows drill script: `scripts/backup-restore-drill.ps1`.)*

### Application Rollback
- **Vercel:** Dashboard -> **Deployments** -> select previous healthy deployment -> **Promote to Production** (instant edge rollback).
- **Render:** Dashboard -> **Events / Deploys** -> select previous known-good deploy -> **Rollback to this deploy** (or redeploy prior release tag `v*.*.*`).
- **Database Migrations:** Only roll back schema cleanly via `node apps/backend/dist/database/migrate.js down` if the schema change is backwards-compatible and no ledger entries depend on new columns; otherwise roll forward with a hotfix PR.

---

## 14. Remaining Blockers & Assessment 14 Submission Audit

| Assessment 14 / Submission Requirement | Status on Free Cloud Stack | Details & Limitations |
|---|---|---|
| **Public HTTPS Frontend & API** | **Ready** *(once deployed)* | Managed TLS via Vercel Edge + Render TLS (`Strict` HSTS/headers configured). |
| **Private Analytics & Non-Root Docker** | **Satisfied** | FastAPI bound to `127.0.0.1:8000` inside `Dockerfile.render` running as non-root `node` user. |
| **Restricted PostgreSQL Access & TLS** | **Satisfied** | Verified TLS (`verify-full` + `supabase-ca.crt`) on `fincore` schema; tests isolated from cloud DB. |
| **Encrypted Backup & Restore Evidence** | **Locally Verified / Manual in Free Cloud** | Automated scheduled backups are not built into Render/Supabase free tiers; manual encrypted drill verified (`docs/evidence/assessment-14/backup-restore-drill.txt`). |
| **Continuous Uptime & Custom Domain** | **Free-Tier Limited** | `.vercel.app` & `.onrender.com` URLs; Render Free sleeps after 15 min idle. |
| **Pending External Provisioning** | **Action Needed by User** | Provision Vercel + Render services + Render Key Value free instance, configure `/etc/secrets/supabase-ca.crt`, update Razorpay webhook URL, and tag final release `v1.0.0`. |
| **Pre-existing ESLint Warning** | **Non-blocking** | `apps/frontend/src/app/page.tsx:3` has unused `Activity` import warning from commit `1f35e28` (`0` ESLint errors). |

---

## 15. Current Git and CI Status

- **Current Working Branch:** `chore/deployment-readiness` *(branched from `main` at `1f35e28` to protect `main` prior to PR review)*.
- **Recent `main` History:**
  - `1f35e28` — `change in frontend` (removed System Status navbar link in `apps/frontend/src/app/page.tsx`)
  - `2243612` — `Merge pull request #6 from MayankAgrawal2005/fix/final-rbac-analytics-and-ui`
  - `151fbe2` — `test,docs: add hold visibility regression tests and update PROGRESS.md`
  - `fe2f6de` — `fix(wallet,ui): surface held balances, enforce available funds, and polish finance calculator`
- **Latest GitHub Actions CI Run:** `FinCore CI Checks` Run `#47360611525` (`https://github.com/MayankAgrawal2005/FinCore/actions/runs/47360611525`) on PR #6 (`fix/final-rbac-analytics-and-ui`) -> **`completed` / `success`**.
- **Deployment-Readiness Verification Results (Current Branch `chore/deployment-readiness`):**
  - `npm run typecheck`: PASS (`0` errors)
  - `npm run lint`: PASS (`0` errors; `1` pre-existing warning in `apps/frontend/src/app/page.tsx:3` from `1f35e28`)
  - `npm run test:frontend`: PASS (`12` files passed, `26` tests passed)
  - `npm run test:backend`: `9` files / `33` tests passed prior to final test additions; targeted readiness run after final edits passed `tests/health.test.ts` (`7` passed), `tests/assessment04.integration.test.ts` (`3` passed), and `tests/assessment08.integration.test.ts` (`4` passed) against isolated `TEST_DATABASE_URL` with mocked external HTTP calls (zero Mailtrap/Twilio/Razorpay sandbox quota consumed)
  - `npm run test:analytics`: PASS (`7` pytest tests passed in `2.28s`)
  - `docker build -f Dockerfile.render` under `--memory=512m`: PASS (`547 MB` image; `/ready` `200` with `postgres: ok`, `redis: ok`, `analytics: ok`; live container **`127.1 MiB / 512 MiB` (`24.83%`)**; verified `Access-Control-Allow-Origin` and `Cache-Control: no-store, no-cache, must-revalidate, private`)
- **Latest Playwright E2E Suite (Verified on `151fbe2`):** `8 passed (25.0s)` covering all 5 RBAC roles, Holds & Settlements, Financial Calculator, cross-session customer held-balance transfer enforcement, statements, and refunds against isolated `TEST_DATABASE_URL`.
