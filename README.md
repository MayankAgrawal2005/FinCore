# FinCore — Simulated Digital Wallet, Ledger & Payment Processing Platform

> **Educational Simulation Notice:** FinCore is an educational software engineering project using **simulated INR funds** and **synthetic users**. No real money, live banking credentials, production payment keys, or real KYC data may be used.

## 1. Project Overview

FinCore simulates a digital finance platform where customers can manage wallets (with Total, Available, and Held balance visibility), add beneficiaries, execute atomic transfers, review statements/CSV exports, create Razorpay test-mode top-up intents, and raise disputes, while role-separated operations staff investigate risk alerts, manage holds & settlements, process refunds/reversals, and verify double-entry ledger reconciliation.

- **Authoritative Requirements:** [REQUIREMENTS.md](REQUIREMENTS.md)
- **Engineering Rules & Git Workflow:** [AGENTS.md](AGENTS.md)
- **Assessment Progress Tracker:** [PROGRESS.md](PROGRESS.md)
- **Zero-Cost Cloud Deployment Guide (Vercel + Render + Supabase):** [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)
- **Technical & Testing Reports (PDF):** [docs/reports/](docs/reports/)

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, Lucide React |
| Core API | Node.js, Express.js, TypeScript, Zod, Helmet, CORS, Pino, Swagger/OpenAPI |
| Database | PostgreSQL via `pg` + `node-pg-migrate` (isolated local Docker PostgreSQL or Supabase Session Pooler) |
| Python Service | Python 3.11+, FastAPI, Uvicorn, Pydantic (`Decimal`), `pydantic-settings`, HTTPX |
| Cache & Jobs | Redis, `ioredis`, BullMQ |
| Testing | Vitest, React Testing Library, Supertest, pytest, Playwright |
| DevOps | Git, GitHub, Docker Compose, GitHub Actions, Caddy / Render / Vercel |

## 3. Architecture Overview

- **Next.js Frontend (`apps/frontend`, port `3000`)**: User interface consuming Express API endpoints (with production same-origin `/api/*` rewrite support in `apps/frontend/next.config.ts`). Contains no database credentials or server secrets.
- **Express Core API (`apps/backend`, port `5000`)**: System of record for business logic, server-side 5-role RBAC, HttpOnly JWT + rotating refresh sessions + CSRF, PostgreSQL transactions, BullMQ jobs, and API versioning (`/api/v1`). Proxies health/calculation/risk calls to FastAPI with timeouts and request IDs (`x-request-id`).
- **FastAPI Analytics Service (`apps/analytics`, port `8000`)**: Bounded internal `Decimal` financial calculation and rule-based decision-support risk service. Does not write directly to the ledger.
- **PostgreSQL**: Authoritative double-entry ledger store (`fincore` schema, 19 tables across migrations `001`–`006`).
- **Redis (`6379`)**: Cache and BullMQ backing store (never the source of financial truth; stale `fincore.notification_jobs` recover automatically from PostgreSQL).

## 4. Repository Structure

```text
FinCore/
  apps/
    frontend/             # Next.js App Router UI (port 3000)
    backend/              # Express TypeScript Core API & BullMQ worker (port 5000)
      src/
        config/           # Zod env validation & OpenAPI spec
        database/         # pg pool, TLS config, SELECT 1 check, migrate & synthetic seed
        middleware/       # Auth/JWT/CSRF/RBAC, rate-limiter, request ID, Pino logger, errors
        modules/          # 20 domain modules (transfers, holds, settlements, webhooks, etc.)
        workers/          # Redis & BullMQ queue producer, worker, hold expiry, PG recovery
        utils/            # Logger, AppError, money formatting, FastAPI HTTP client
      tests/              # Backend Vitest + Supertest integration & unit suites
    analytics/            # Python FastAPI service (port 8000)
      app/                # main.py, calculations.py, risk.py, config.py
      tests/              # pytest calculation, risk & telemetry regression tests
      requirements.txt    # Pinned Python dependencies
  database/
    migrations/           # node-pg-migrate SQL migrations (001 through 006)
  tests/e2e/              # Playwright end-to-end multi-role tests
  docs/                   # Assessments 01–15, diagrams, evidence, incidents, reports
  postman/                # Postman collections & environment
  scripts/                # Dev runner, Python runner, Render supervisor, backup drill
  .github/                # PR checks & release GitHub Actions workflows
  Dockerfile.render       # Single-container Render deployment image
  docker-compose.yml      # Local Redis (6379), test PostgreSQL (5433) & full-stack profile
  DEPLOYMENT_GUIDE.md     # Complete Vercel + Render + Supabase + Redis setup guide
```

## 5. Prerequisites

| Tool | Recommended / Tested Version | Notes |
|---|---|---|
| Node.js | `v20+` (tested `v22.18.0`) | `>= 20.0.0` required |
| npm | `10+` (tested `10.9.3`) | Workspaces use root `package-lock.json` |
| Python | `3.11+` (tested `3.11.8`) | Virtual environment at `apps/analytics/.venv` |
| Docker & Compose | Docker Desktop / Engine | Needed for local Redis (`6379`) and test Postgres (`5433`) |

## 6. Installation Commands

1. Install Node.js workspace dependencies from the repository root:

```powershell
npm install
```

2. Create and populate the Python virtual environment for `apps/analytics`:

**Windows PowerShell:**
```powershell
python -m venv apps\analytics\.venv
.\apps\analytics\.venv\Scripts\python.exe -m pip install --upgrade pip
.\apps\analytics\.venv\Scripts\pip.exe install -r apps\analytics\requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv apps/analytics/.venv
./apps/analytics/.venv/bin/pip install --upgrade pip
./apps/analytics/.venv/bin/pip install -r apps/analytics/requirements.txt
```

3. *(Optional — required only if running Playwright E2E tests)* Install Playwright Chromium:

```powershell
npx playwright install chromium
```

## 7. Environment Configuration (Required vs Optional)

Never commit real `.env` files, credentials, tokens, or TLS keys. Only `.env.example` templates are tracked in Git.

### Copy Templates

**Windows PowerShell:**
```powershell
Copy-Item apps\backend\.env.example apps\backend\.env
Copy-Item apps\frontend\.env.example apps\frontend\.env.local
Copy-Item apps\analytics\.env.example apps\analytics\.env
```

**macOS / Linux:**
```bash
cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env.local
cp apps/analytics/.env.example apps/analytics/.env
```

### What Reviewers Must Set in Each `.env` File

1. **`apps/backend/.env`** *(Server-only — loaded automatically outside `NODE_ENV=test`)*:
   - **`DATABASE_URL` (Required):**
     - **Option A — Run 100% locally with Docker Compose (no Supabase account needed):**
       ```env
       DATABASE_URL=postgresql://fincore_test:fincore_test_password@localhost:5433/fincore_test
       DATABASE_SSL_MODE=disable
       ```
     - **Option B — Supabase Cloud PostgreSQL:**
       Use the Supabase **Session Pooler** URI (port `5432`) with `DATABASE_SSL_MODE=verify-full` and download your Supabase root CA file locally (e.g., `./certs/prod-ca-2021.crt`) into `DATABASE_SSL_CA_PATH`. Never set `rejectUnauthorized: false`.
   - **`TEST_DATABASE_URL` (Required for running automated tests):**
     Keep as `postgresql://fincore_test:fincore_test_password@localhost:5433/fincore_test` with `TEST_DATABASE_SSL_MODE=disable`. Automated tests only connect to `TEST_DATABASE_URL` and never reset `DATABASE_URL`.
   - **`REDIS_URL` (Required):** `redis://localhost:6379` (matches Docker Compose Redis).
   - **`JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (Required, >= 32 chars each):**
     Replace placeholders with two distinct random strings (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   - **`DEMO_USER_PASSWORD` (Required before `db:seed` / `db:seed:test`, >= 8 chars):**
     Set any local password you want assigned to the seeded demo accounts (e.g., `FinCoreDemoPass123!`).
   - **Sandbox Provider Variables (Optional for local review):**
     Leave `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `MAILTRAP_*`, and `TWILIO_*` **blank** if you do not have sandbox keys. Core wallet transfers, holds, settlements, refunds, disputes, analytics, and automated tests work cleanly without them (`sandbox_skipped` logged for notifications; pending payment intents work locally). Live keys (`rzp_live_`, `sk_live_`) are strictly rejected.

2. **`apps/frontend/.env.local`** *(Public client config only)*:
   - `NEXT_PUBLIC_API_URL=http://localhost:5000`
   - `BACKEND_INTERNAL_URL=` *(leave blank locally; set only on Vercel for cloud same-origin proxy)*
   - `NEXT_PUBLIC_APP_ENV=development`

3. **`apps/analytics/.env`**:
   - Defaults (`APP_ENV=development`, `HOST=0.0.0.0`, `PORT=8000`, `LOG_LEVEL=INFO`, `BACKEND_URL=http://localhost:5000`) work out of the box.

## 8. Database Infrastructure, Migrations & Demo Accounts

1. Start local Redis (`6379`) and PostgreSQL (`5433`):

```powershell
npm run infra:up
npm run infra:ps
```

2. Verify connectivity and apply migrations + synthetic demo seed:

```powershell
npm run db:check          # Checks DATABASE_URL (Option A or B above)
npm run db:migrate        # Applies migrations 001–006 to fincore schema
npm run db:seed           # Seeds synthetic demo accounts & initial INR ledger entries
```

*(If running against `TEST_DATABASE_URL` separately, use `npm run db:check:test`, `npm run db:migrate:test`, and `npm run db:seed:test`.)*

### Seeded Synthetic Accounts (Password = your `DEMO_USER_PASSWORD`)

| Role | Email | Wallet / Access Scope |
|---|---|---|
| Customer 1 | `aarav.customer@fincore.demo` | Wallet `FCW-100001` (simulated INR funded balance) |
| Customer 2 | `priya.customer@fincore.demo` | Wallet `FCW-100002` (simulated INR funded balance) |
| Support Agent | `support.agent@fincore.demo` | `/operations`, customer lookup, disputes management |
| Operations Analyst | `ops.analyst@fincore.demo` | Risk alerts, financial reports, read-only holds/reconciliation |
| Finance Admin | `finance.admin@fincore.demo` | Holds (create/release/capture/expire), settlements, refunds, reversals |
| Platform Admin | `platform.admin@fincore.demo` | User/role governance, session revocation, audit & `/ready` health |

## 9. Running Locally

Start Frontend (`3000`), Express Backend (`5000`), and FastAPI Analytics (`8000`) together:

```powershell
npm run dev
```

*(Optional)* Start the BullMQ background worker (notification delivery + overdue hold expiration sweep) in a second terminal:

```powershell
npm run worker --workspace=@fincore/backend
```

Or run every service individually in separate terminals:

```powershell
npm run dev:frontend
npm run dev:backend
npm run dev:analytics
npm run worker --workspace=@fincore/backend
```

Or run the full containerized stack locally against isolated test services:

```powershell
docker compose --profile full-stack up -d --build
```

To stop Docker containers:

```powershell
npm run infra:down
```

## 10. Health, UI & API URLs

- **Frontend Home, Auth & Status:** `http://localhost:3000`, `/login`, `/register`, `/status`
- **Customer Portal:** `/customer`, `/customer/wallet`, `/customer/beneficiaries`, `/customer/send`, `/customer/transactions`, `/customer/statements`, `/customer/payment-intents`, `/customer/disputes`, `/customer/security`
- **Staff Operations Console (Role-Separated):** `/operations`, `/operations/customers`, `/operations/transactions`, `/operations/adjustments`, `/operations/finance`, `/operations/disputes`, `/operations/reports`, `/operations/risk-alerts`, `/operations/admin`, `/operations/audit`
- **Backend Health & Readiness:** `http://localhost:5000/health`, `http://localhost:5000/ready`
- **Backend API & Swagger Docs:** `http://localhost:5000/api/v1`, `http://localhost:5000/api/docs`, `http://localhost:5000/api/openapi.json`
- **Analytics Health & Readiness:** `http://localhost:8000/health`, `http://localhost:8000/ready`
- **Local Webhook Proxy (optional manual Razorpay tunnel):** `node scripts/razorpay-webhook-proxy.mjs` (`127.0.0.1:5055` -> `POST /api/v1/webhooks/razorpay` on `5000`)

## 11. Testing, Linting & Building

Ensure `npm run infra:up` is running (`postgres-test` on `5433` and `redis` on `6379`) before backend or E2E suites. External Razorpay/Mailtrap/Twilio calls are mocked in automated tests so no external quotas are consumed.

```powershell
npm run lint           # ESLint across frontend & backend
npm run typecheck      # TypeScript checks across frontend & backend
npm run test:frontend  # Frontend Vitest + React Testing Library (12 files / 26 tests)
npm run test:backend   # Backend Vitest + Supertest (9 files, isolated TEST_DATABASE_URL)
npm run test:analytics # Analytics pytest (apps/analytics/.venv, 8 tests)
npm test               # All Node + Python unit/integration tests
npm run build          # Production builds for frontend & backend

# Playwright E2E suite (--workers=1 required for clean DB reset between specs;
# stop dev servers first or run on clean .next directory)
npx playwright test --config=apps/frontend/playwright.config.ts --workers=1

# Assessment 14 isolated AES-256 encrypted DB backup & restore drill
powershell -ExecutionPolicy Bypass -File scripts\backup-restore-drill.ps1
```

## 12. Cloud Deployment & Governance

- Zero-cost deployment instructions for **Vercel (Frontend)**, **Render Free Docker (`Dockerfile.render`)**, **Render Free Key Value**, and **Supabase Session Pooler** are documented in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
- Production VPS Compose & TLS proxy configs live in `docker-compose.prod.yml`, `deploy/caddy/Caddyfile`, `.env.staging.example`, and `.env.production.example`.
- Postman collection & environment live under `postman/`; Mermaid diagrams under `docs/architecture/diagrams.md`; financial incident simulations under `docs/incidents/financial-incident-simulations.md`; PDF reports under `docs/reports/`.

## 13. Known Limitations

- **Simulated Currency & Keys:** Only simulated INR balances and Razorpay Test Mode keys (`rzp_test_*`) are supported; live payment keys are rejected at configuration validation time.
- **Sandbox Notifications:** Mailtrap captures emails strictly inside Mailtrap Sandbox; Twilio Trial SMS sends only when an explicitly authorized `TWILIO_TEST_RECIPIENT` is configured (otherwise records `sandbox_skipped`).
- **Free-Tier Hosting Trade-Offs:** On Render Free, idle instances sleep after 15 minutes (~30–60s cold wake) and Redis is non-persistent; authoritative PostgreSQL tables (`fincore.notification_jobs`, `fincore.holds`) recover pending work on wakeup.
