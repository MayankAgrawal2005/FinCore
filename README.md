# FinCore — Simulated Digital Wallet, Ledger & Payment Processing Platform

> **Educational Simulation Notice:** FinCore is an educational software engineering project using **simulated INR funds** and **synthetic users**. No real money, live banking credentials, production payment keys, or real KYC data may be used.

## 1. Project Overview

FinCore simulates a digital finance platform where customers can manage wallets, add beneficiaries, execute transfers, review statements, and raise disputes, while operations staff investigate suspicious activity and reconcile payment-provider events.

- **Authoritative Requirements:** [REQUIREMENTS.md](REQUIREMENTS.md)
- **Engineering Rules & Git Workflow:** [AGENTS.md](AGENTS.md)
- **Assessment Progress Tracker:** [PROGRESS.md](PROGRESS.md)

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, Lucide React, shadcn/ui foundation |
| Core API | Node.js, Express.js, TypeScript, Zod, Helmet, CORS, Pino, Swagger/OpenAPI |
| Database | PostgreSQL via `pg` + `node-pg-migrate` (Supabase cloud dev DB; isolated local PostgreSQL for tests) |
| Python Service | Python 3, FastAPI, Uvicorn, Pydantic, `pydantic-settings`, HTTPX |
| Cache & Jobs | Redis, `ioredis`, BullMQ |
| Testing | Vitest, React Testing Library, Supertest, pytest, Playwright |
| DevOps | Git, GitHub, Docker Compose, GitHub Actions |

## 3. Architecture Overview

- **Next.js Frontend (`apps/frontend`, port `3000`)**: User interface consuming Express API endpoints. Contains no database credentials or server secrets.
- **Express Core API (`apps/backend`, port `5000`)**: System of record for business logic, authorization, PostgreSQL transactions, BullMQ jobs, and API versioning (`/api/v1`). Proxies health/calculation calls to FastAPI with timeouts and request IDs (`x-request-id`).
- **FastAPI Analytics Service (`apps/analytics`, port `8000`)**: Bounded internal calculation and risk-analytics service. Does not write directly to the ledger.
- **PostgreSQL**: Primary relational store (Supabase for cloud development; isolated local PostgreSQL on host port `5433` for automated tests).
- **Redis (`6379`)**: Cache and BullMQ backing store (never the source of financial truth).

## 4. Repository Structure

```text
FinCore/
  apps/
    frontend/             # Next.js App Router UI (port 3000)
    backend/              # Express TypeScript Core API (port 5000)
      src/
        config/           # Zod env validation & OpenAPI spec
        database/         # pg pool, TLS config, SELECT 1 check, migration runner
        middleware/       # Request ID, Pino logger, 404 & error handlers
        modules/          # Feature modules (health/readiness in Phase 00)
        workers/          # Redis & BullMQ foundation
        utils/            # Logger, AppError, FastAPI HTTP client
      tests/              # Backend Vitest + Supertest tests
    analytics/            # Python FastAPI service (port 8000)
      app/                # FastAPI entrypoint & Pydantic settings
      tests/              # pytest health/readiness tests
      requirements.txt    # Pinned Python dependencies
  database/
    migrations/           # node-pg-migrate migrations (added in Assessment 01+)
    seeds/                # Synthetic seed data (added in Assessment 01+)
  tests/e2e/              # Playwright end-to-end tests
  docs/                   # Assessments, architecture diagrams, evidence, incidents
  postman/                # Postman collections (Assessment 13)
  scripts/                # Cross-platform dev & Python runner scripts
  .github/                # PR checks workflow & PR template
  docker-compose.yml      # Local Redis (6379) & isolated test PostgreSQL (5433)
  .env.example            # Root placeholder environment reference
```

## 5. Prerequisites & Verified Local Versions

Verified on Windows development machine during Phase 00 setup:

| Tool | Verified Version | Status |
|---|---|---|
| Node.js | `v22.18.0` | Installed |
| npm | `10.9.3` | Installed |
| Python | `3.11.8` | Installed |
| pip | `24.0` | Installed |
| Git | `2.41.0.windows.3` | Installed |
| Docker | `29.10.1` | Installed & running |
| Docker Compose | `v5.8.1` | Installed & running |

## 6. Installation Commands (Windows PowerShell)

1. Install Node.js workspace dependencies from the repository root:

```powershell
npm install
```

2. Create and populate the Python virtual environment for `apps/analytics`:

```powershell
python -m venv apps\analytics\.venv
.\apps\analytics\.venv\Scripts\Activate.ps1
pip install -r apps\analytics\requirements.txt
```

To deactivate the Python virtual environment later:

```powershell
deactivate
```

## 7. Environment Configuration

Never commit real `.env` files, credentials, tokens, or TLS keys. Only `.env.example` templates are tracked in Git.

Each application loads its own configuration file:

| Application | File Loaded | Template | Notes |
|---|---|---|---|
| Express Backend | `apps/backend/.env` (falls back to root `.env`) | `apps/backend/.env.example` / `.env.example` | Server-only (`DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL`, `JWT_*`) |
| Next.js Frontend | `apps/frontend/.env.local` | `apps/frontend/.env.example` | Public `NEXT_PUBLIC_*` variables only |
| FastAPI Analytics | `apps/analytics/.env` | `apps/analytics/.env.example` | Service host, port, log level |

Copy the templates locally:

```powershell
Copy-Item apps\backend\.env.example apps\backend\.env
Copy-Item apps\frontend\.env.example apps\frontend\.env.local
Copy-Item apps\analytics\.env.example apps\analytics\.env
```

## 8. Supabase PostgreSQL Setup & Migrations

1. Create a Supabase project for FinCore development.
2. Do **not** use the public Supabase Data API or Supabase Auth to bypass Express authorization. Domain tables are placed in the dedicated `fincore` PostgreSQL schema.
3. Obtain the PostgreSQL connection string:
   - Use the **Direct connection** if your network supports IPv6, **or** the **Session Pooler** connection on port `5432`.
4. Set `DATABASE_URL` and `DEMO_USER_PASSWORD` in `apps/backend/.env`.
5. Keep TLS certificate verification enabled (`DATABASE_SSL_MODE=verify-full`). Download the Supabase root CA certificate locally (do not commit `.crt`/`.pem` files) and set `DATABASE_SSL_CA_PATH` if needed. Never set `rejectUnauthorized: false`.
6. Verify database connectivity (`SELECT 1`):

```powershell
npm run db:check        # Supabase PostgreSQL (verified TLS)
npm run db:check:test   # Isolated local Docker PostgreSQL (port 5433)
```

7. Run migrations and idempotent synthetic seeds (verify on local test DB first):

```powershell
npm run db:migrate:test
npm run db:seed:test
npm run db:migrate
npm run db:seed
```

8. **Test database isolation:** Automated tests only read `TEST_DATABASE_URL` when `NODE_ENV=test` (with `TEST_DATABASE_SSL_MODE=disable` allowed only for localhost) and never touch `DATABASE_URL`.

## 9. Redis & Local Test PostgreSQL (Docker Compose)

When Docker Desktop and Docker Compose are installed and running:

```powershell
npm run infra:up
npm run infra:ps
```

This starts (bound to `127.0.0.1` localhost only):
- **Redis** on `127.0.0.1:6379` (persistent `fincore_redis_data` volume)
- **Isolated test PostgreSQL** on `127.0.0.1:5433` (persistent `fincore_postgres_test_data` volume, avoiding conflicts with port `5432`)

To stop containers:

```powershell
npm run infra:down
```

## 10. Running Locally

Start all three services together from the repository root:

```powershell
npm run dev
```

Or run each service in its own PowerShell terminal:

```powershell
npm run dev:frontend   # Next.js on http://localhost:3000
npm run dev:backend    # Express on http://localhost:5000
npm run worker --workspace=@fincore/backend  # BullMQ notification & hold-expiry worker
npm run dev:analytics  # FastAPI on http://localhost:8000 (uses apps/analytics/.venv)
```

Or run the full containerized stack locally against isolated test services:

```powershell
docker compose --profile full-stack up -d --build
```

To run FastAPI directly with an activated virtual environment:

```powershell
cd apps\analytics
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

## 11. Health & Documentation URLs

- Frontend landing / login / register: `http://localhost:3000`, `/login`, `/register`, `/status`
- Customer portal: `/customer`, `/customer/wallet`, `/customer/beneficiaries`, `/customer/send`, `/customer/transactions`, `/customer/statements`, `/customer/payment-intents`, `/customer/disputes`, `/customer/security`
- Operations portal (role-tailored staff consoles): `/operations`, `/operations/customers` (Support/Analyst/Finance), `/operations/transactions` (`finance_admin` refund/reversal actions), `/operations/adjustments` (`finance_admin`), `/operations/finance` (Holds, Settlements, Customer Balances & Reconciliation), `/operations/disputes` (`support_agent` mutations; Analyst/Finance read-only), `/operations/reports` (charts & Python ledger verification), `/operations/risk-alerts` (Analyst/Finance), `/operations/admin` (`platform_admin`), `/operations/audit` (`platform_admin`)
- Webhook-only local proxy (for Razorpay Quick Tunnel testing): `node scripts/razorpay-webhook-proxy.mjs` (forwards only `POST /api/v1/webhooks/razorpay` on `127.0.0.1:5055` -> `5000`)
- Backend liveness: `http://localhost:5000/health`
- Backend readiness (PostgreSQL, Redis, Analytics): `http://localhost:5000/ready`
- Backend API v1 metadata: `http://localhost:5000/api/v1` (auth/MFA/sessions, admin, accounts, wallets, beneficiaries, transfers, payment intents + Razorpay Test Checkout verification, holds, settlements, refunds, reversals, disputes, statements, reconciliation, calculations, risk alerts, raw-body webhooks at `/api/v1/webhooks/razorpay`)
- Backend Swagger UI: `http://localhost:5000/api/docs`
- Backend OpenAPI JSON: `http://localhost:5000/api/openapi.json`
- Analytics liveness: `http://localhost:8000/health`
- Analytics readiness: `http://localhost:8000/ready`

## 12. Testing, Linting & Building

```powershell
npm run lint           # ESLint across frontend & backend
npm run typecheck      # TypeScript checks across frontend & backend
npm run test:frontend  # Frontend Vitest + React Testing Library
npm run test:backend   # Backend Vitest + Supertest (uses isolated TEST_DATABASE_URL)
npm run test:analytics # Analytics pytest (via apps/analytics/.venv)
npm run test:e2e       # Playwright E2E customer journey (requires running app + test DB)
npm test               # All Node + Python unit/integration tests
npm run build          # Production builds for frontend & backend
powershell -ExecutionPolicy Bypass -File scripts\backup-restore-drill.ps1  # Isolated DB backup & restore drill
```

## 13. Git, Governance & Production Deployment Templates

1. `main` is the protected base branch.
2. Phases 00–03 were delivered on individual branches (`PR #1`–`PR #4`); Assessments 04–15 are consolidated on `feature/complete-fincore` for final review into `main`.
3. Postman collections & environments live under `postman/`; Mermaid architecture & ER diagrams under `docs/architecture/diagrams.md`; controlled financial incident simulations under `docs/incidents/financial-incident-simulations.md`.
4. Production deployment templates live in `docker-compose.prod.yml`, `deploy/caddy/Caddyfile`, `.env.staging.example`, and `.env.production.example`.

## 14. Known External Limitations

- **Razorpay Test Mode & Webhook Secret:** Server-side Razorpay Test Mode orders (`rzp_test_*`) and checkout verification are active (`PAYMENT_PROVIDER=razorpay`). `RAZORPAY_WEBHOOK_SECRET` must be set identically in `apps/backend/.env` and Razorpay Dashboard (for `payment.captured`, `payment.failed`, `order.paid` -> `POST /api/v1/webhooks/razorpay`) before accepting remote webhooks; while unset, unsigned requests are rejected cleanly with `503`.
- **Mailtrap & Twilio Trial Limits:** Mailtrap Sandbox email delivery is verified against inbox `5072060` (free-tier per-second throttling handled via BullMQ `attempts: 3`, `5s` exponential backoff). Twilio runs on an unpaid Trial account with `0` verified recipients; `TWILIO_TEST_RECIPIENT` is required before sending SMS so arbitrary customer numbers are never messaged (`sandbox_skipped` when unset).
- **Public Cloud Hosting:** Live HTTPS reverse proxy deployment via Caddy awaits a cloud VM and domain DNS configuration.
- **Dependency Advisories:** Phase 00 tracked breaking major upgrades (`next@16`, `zod@4`, `node-pg-migrate@9`); production Docker/CI configs keep dependency versions pinned and reproducible.
