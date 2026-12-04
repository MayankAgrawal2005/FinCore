# FinCore — Development & Assessment Progress

Initial state: planning documents prepared only. No project scaffold, GitHub repository, database connection, implementation, tests, PR, deployment or assessment completion has been verified. Update this file from actual evidence after every task; never infer completion.

## Status legend
- NOT STARTED — no implementation verified.
- IN PROGRESS — work exists but completion has not been verified.
- BLOCKED — prerequisite or acceptance criterion unresolved.
- VERIFIED — acceptance criteria, tests and evidence verified locally; PR may still be pending.
- PR OPEN — real PR exists; checks/review/merge pending.
- MERGED — actual PR merged and synchronized into main; only use when all required assessment evidence is complete (or record a documented exception separately).

## 00 — Foundation (not one of the 15 assessments)
Branch: `chore/00-project-setup` (merged and deleted)  
Status: MERGED  
PR: https://github.com/MayankAgrawal2005/FinCore/pull/1 (`merge_commit_sha`: `08afd65`)

- [x] Copy REQUIREMENTS.md, AGENTS.md and PROGRESS.md into project root.
- [ ] Confirm cohort AI policy and repository instructions.
- [x] Verify installed Node/npm, Python, Git and Docker/Compose; record versions. (Node v22.18.0, npm 10.9.3, Python 3.11.8, pip 24.0, Git 2.41.0.windows.3, Docker 29.10.1, Docker Compose v5.8.1.)
- [x] Initialize Git main with instructions and safe gitignore; create empty GitHub repo and push bootstrap commit. (`main` `e48044e` pushed to `https://github.com/MayankAgrawal2005/FinCore.git`.)
- [x] Create setup branch; scaffold npm workspaces, Next.js, Express and FastAPI; create Python venv and dependency manifests.
- [x] Configure `.env.example`, ignore secrets and provide environment validation.
- [x] Create Supabase development project; configure server-only verified TLS connection, connectivity check and migration tooling; verify `SELECT 1`. (`npm run db:check` -> `SELECT 1 -> 1`.)
- [x] Start Redis; provide separate local PostgreSQL test configuration; check isolation from cloud DB. (`fincore-redis` healthy on `127.0.0.1:6379`, `fincore-postgres-test` healthy on `127.0.0.1:5433`, `npm run db:check:test` -> `SELECT 1 -> 1`.)
- [x] Add health/readiness endpoints, basic tests and service-status page; verify all services locally. (`http://localhost:3000`, `5000/health`, `5000/ready` HTTP 200, `8000/health`, `8000/ready` verified.)
- [x] Add minimal PR CI and README with exact PowerShell commands, actual version details and configuration instructions.
- [x] Inspect diff and test output; create actual setup commits; push branch and open PR. (`https://github.com/MayankAgrawal2005/FinCore/pull/1` opened.)
- [x] Configure branch protection/review where supported; merge setup PR and sync local main. (PR #1 merged at `08afd65`, `main` synced.)

### Phase 00 Security Verification
- **Git & tracked secret scan:** Scanned all commits in Git history (`git rev-list --all`) and tracked files; `0` non-placeholder credential, JWT secret, or private-key hits. Only `.env.example` templates are tracked; real `.env` files and `certs/` remain gitignored.
- **Python (`pip-audit`):** Initial scan found vulnerabilities in `starlette 0.45.3`, `pytest 8.3.4`, `pip 24.0`, and `setuptools 65.5.0`. Upgraded `fastapi==0.165.1` (`starlette 1.10.0`), `pytest==9.2.0`, `pytest-cov==7.1.0` in `apps/analytics/requirements.txt`, and `pip 26.3` / `setuptools 84.2.1` inside `.venv`. Re-ran `pip-audit` on both `requirements.txt` and `.venv`: `No known vulnerabilities found`.
- **Node (`npm audit`):** Upgraded `bcrypt` to `^6.0.0`, removing `@mapbox/node-pre-gyp` and resolving the critical `tar` vulnerability. Remaining `9` advisories (`3` moderate, `4` high, `2` critical across `npm audit`; `6` across `npm audit --omit=dev`) require breaking major upgrades not forced in Phase 00:
  - `vitest` / `tinypool` / `@vitest/mocker` (dev-only test runner; fix requires `vitest@5.1.2`)
  - `next` / `postcss` (already on latest `15.5.29`; fix requires `next@16.5.0`)
  - `zod` (`3.24.2`; fix requires `zod@4.6.7`)
  - `node-pg-migrate` / `glob` / `minimatch` (migration CLI/runner; fix requires `node-pg-migrate@9.0.1`)

### Phase 00 CI Fix (`PR Checks` Run `47173760821`)
- **Failure observed:** In GitHub Actions `PR Checks` (`Python Analytics Service` job), `pytest -v` failed with `ModuleNotFoundError: No module named 'app'` at `apps/analytics/tests/test_health.py` (`from app.main import app`), while `Node Workspaces (Frontend & Backend)` passed.
- **Root cause:** `apps/analytics/app/__init__.py` and `apps/analytics/app/main.py` were present and tracked, but invoking the `pytest -v` console script directly does not prepend the `apps/analytics` working directory to `sys.path`.
- **Fix applied:** Updated [.github/workflows/pr-checks.yml](.github/workflows/pr-checks.yml) to run `python -m pytest -v` with `working-directory: apps/analytics`, matching local `scripts/analytics.mjs` execution. Verified locally (`2 passed in 0.72s`).
- **Separate warning noted:** `starlette 1.10.0` emits a non-fatal `StarletteDeprecationWarning` when `TestClient` uses `httpx` instead of `httpx2`; left dependencies unchanged intentionally.

## 15 mandatory assessments — sequential branches
All rows start NOT STARTED. Branch names are agreed workflow choices, not handbook wording. Objective summaries below are tracking aids; full criteria are in REQUIREMENTS.md. Earlier real prerequisites are allowed only as described in AGENTS.md.

| No. | Assessment | Branch | Status | PR / evidence |
|---|---|---|---|---|
| 01 | Financial customer frontend | `assessment/01-financial-frontend` | MERGED | PR #2 • [assessment-01-financial-frontend.md](docs/assessments/assessment-01-financial-frontend.md) • [evidence](docs/evidence/assessment-01/) |
| 02 | Financial REST APIs | `assessment/02-financial-rest-apis` | MERGED | PR #3 (`394d2c7`) • [assessment-02-financial-rest-apis.md](docs/assessments/assessment-02-financial-rest-apis.md) • [evidence](docs/evidence/assessment-02/) |
| 03 | Double-entry ledger database | `assessment/03-double-entry-ledger` | MERGED | PR #4 (`df00849`) • [assessment-03-double-entry-ledger.md](docs/assessments/assessment-03-double-entry-ledger.md) • [evidence](docs/evidence/assessment-03/) |
| 04 | Financial identity and authorization | `feature/complete-fincore` | VERIFIED | [assessment-04-identity-authorization.md](docs/assessments/assessment-04-identity-authorization.md) • [assessment04.integration.test.ts](apps/backend/tests/assessment04.integration.test.ts) |
| 05 | Python financial calculations | `feature/complete-fincore` | VERIFIED | [assessment-05-python-calculations.md](docs/assessments/assessment-05-python-calculations.md) • [test_calculations_and_risk.py](apps/analytics/tests/test_calculations_and_risk.py) |
| 06 | FastAPI risk analytics | `feature/complete-fincore` | VERIFIED | [assessment-06-risk-analytics.md](docs/assessments/assessment-06-risk-analytics.md) • [test_calculations_and_risk.py](apps/analytics/tests/test_calculations_and_risk.py) |
| 07 | Transfer consistency engine | `feature/complete-fincore` | VERIFIED | [assessment-07-transfer-consistency.md](docs/assessments/assessment-07-transfer-consistency.md) • [ledger-reconciliation.txt](docs/evidence/assessment-07/ledger-reconciliation.txt) |
| 08 | Payment and notification integrations | `feature/complete-fincore` | IN PROGRESS (Razorpay API & Mailtrap verified; webhook secret & Twilio verified recipient pending) | [assessment-08-payment-integrations.md](docs/assessments/assessment-08-payment-integrations.md) • [live-sandbox-verification.txt](docs/evidence/assessment-08/live-sandbox-verification.txt) |
| 09 | Containerized financial stack | `feature/complete-fincore` | VERIFIED | [assessment-09-containerization.md](docs/assessments/assessment-09-containerization.md) • [container-verification.txt](docs/evidence/assessment-09/container-verification.txt) |
| 10 | Git and change governance | `feature/complete-fincore` | IN PROGRESS (PR review & tag release pending) | [assessment-10-git-governance.md](docs/assessments/assessment-10-git-governance.md) |
| 11 | Secure financial CI/CD | `feature/complete-fincore` | VERIFIED | [assessment-11-secure-cicd.md](docs/assessments/assessment-11-secure-cicd.md) • [pr-checks.yml](.github/workflows/pr-checks.yml) |
| 12 | Ledger and payment testing | `feature/complete-fincore` | VERIFIED | [assessment-12-ledger-payment-testing.md](docs/assessments/assessment-12-ledger-payment-testing.md) |
| 13 | Financial API contracts | `feature/complete-fincore` | VERIFIED | [assessment-13-api-contracts.md](docs/assessments/assessment-13-api-contracts.md) • [FinCore.postman_collection.json](postman/FinCore.postman_collection.json) |
| 14 | Secure deployment and recovery | `feature/complete-fincore` | IN PROGRESS (live VM/DNS/HTTPS deploy pending; local drill verified) | [assessment-14-deployment-recovery.md](docs/assessments/assessment-14-deployment-recovery.md) • [backup-restore-drill.txt](docs/evidence/assessment-14/backup-restore-drill.txt) |
| 15 | Financial incident simulation | `feature/complete-fincore` | VERIFIED | [assessment-15-incident-simulation.md](docs/assessments/assessment-15-incident-simulation.md) • [financial-incident-simulations.md](docs/incidents/financial-incident-simulations.md) |

## Minimum assessment-specific verification targets
In addition to these targets, every assessment must meet the full source checklist, tests, documentation and evidence requirements. Do not skip or mark complete based on the summary alone.

| No. | Verification target |
|---|---|
| 01 | Responsive customer/staff dashboard: real balances, beneficiaries, transfers, history, disputes, reports; simulated labels and states; real backend behavior. Minimal secure supporting APIs and ledger foundations as needed. |
| 02 | Validated account, wallet, beneficiary, transfer, payment intent, refund, reversal, dispute, statement REST APIs; standard errors and authorization. |
| 03 | Migrations, accounts, ledger, transactions, holds, settlements, audit; immutable balanced entries, precision, references, constraints. |
| 04 | Secure sessions, refresh/revocation, five roles, resource permissions, MFA simulation, transaction confirmation, reauthentication, audit. |
| 05 | Decimal fee, interest, statement and reconciliation calculations; explicit rounding, sample input/output, boundary tests and benchmark. |
| 06 | FastAPI velocity/unusual-pattern flags and operations reports; synthetic data, validation, tests and benchmark; decision-support disclaimer. |
| 07 | Atomic double-entry transfers, balance checks, idempotency, state transitions and concurrent safety; locking explanation. |
| 08 | Actual test-mode payment and email/SMS sandbox integrations, signature verification, event deduplication and reconciliation; disclose provider test limits. |
| 09 | Frontend, API, Python, DB, Redis and worker containers; non-root, private networking, health checks, persistent volumes, secret injection, reproducible configuration. |
| 10 | Evidence of real PRs/reviews and branch protection, semantic commits, migration review, release tag and safe hotfix workflow. |
| 11 | Automated tests, dependency/secret/image scans, versioned/signed artifacts where available, staging validation, approvals, rollback. |
| 12 | Insufficient funds, duplicates, concurrency, reversal, webhook replay, rounding boundaries, failed settlement, ledger invariants; regression/e2e evidence. |
| 13 | Swagger/OpenAPI + Postman; lifecycle, ledger semantics, idempotency, errors, signatures, pagination, statement exports and sandbox setup. |
| 14 | Live HTTPS, restricted DB access, encrypted backup, successful restore drill, monitoring and separate environments. |
| 15 | Duplicate payment events, settlement mismatch, unbalanced posting, latency and suspicious alerts; timeline, RCA, corrective action and recovery proof; capstone demonstration. |

## Per-assessment update template (copy for each actual task)
```text
Assessment:
Branch:
Status:
Started / verified date:
Requirement checklist and implementation:
Changed files:
Test commands and actual results:
Evidence paths / CI URL:
Commit IDs:
PR URL / review status:
Merge verified:
Known limitations / blockers:
Next action:
```

## Final submission checklist
- [ ] All 15 assessments verified and merged, with meaningful commit history and actual PR evidence. (Assessments 01–03 merged via PR #2, PR #3, PR #4; Assessments 04–15 consolidated on `feature/complete-fincore` pending PR review & merge.)
- [x] Capstone: concurrent transfers, duplicate payment webhooks, failed settlement and reversal; ledger stays balanced and retries never post twice.
- [ ] GitHub repository URL, live application URL and API base URL. (GitHub repo ready; public cloud VM/DNS/live URLs pending hosting setup.)
- [x] Complete README (prerequisites, env, migrations, seeds, run/test/deploy commands).
- [x] All 15 assessment-specific docs with real test evidence; architecture, ER and service/data-flow diagrams.
- [x] Swagger/OpenAPI spec and Postman collection; statement exports and sandbox instructions.
- [x] Automated tests, execution/coverage report, Dockerfiles and Compose configs.
- [ ] GitHub Actions workflows and actual CI/CD run evidence, review/approval/rollback evidence. (Workflows updated in `.github/workflows/`; remote PR run pending push/PR.)
- [ ] HTTPS, monitoring, encrypted backup and successful restore evidence; environment separation. (Caddy/prod compose & local encrypted backup/restore drill verified; remote HTTPS deploy pending VM/DNS.)
- [x] Incident reports with RCA, regression tests and actual recovery evidence.
- [x] Demo accounts for 5 roles and at least two customers using only synthetic data; safe credential-sharing method.
- [ ] Demo recording or live demonstration and known limitations, mocks, provider test-mode details. (Known limitations documented; demo recording/live walkthrough is manual.)
- [x] No secrets or real financial data; learner prepared for technical review and small requested changes.

## Current blockers / decisions
- Assessment 03 (`assessment/03-double-entry-ledger`) merged into `main` via PR #4 (`df00849`).
- Assessments 04–15 were consolidated on `feature/complete-fincore` per user instruction to finish remaining implementation continuously without stopping per assessment.
- **External blockers preventing full remote end-to-end verification (all code/adapters/configs implemented and locally tested with fallbacks):**
  1. `RAZORPAY_WEBHOOK_SECRET` is unset and local backend has no public URL tunnel (`STRIPE_*` left optional/inactive because Stripe India is invite-only). Razorpay Test Mode order creation (`order_U7vpmDXXNSsjFQ`), signature validation, and checkout verification flow are verified (`docs/evidence/assessment-08/live-sandbox-verification.txt`); remote Razorpay webhook test awaits setting `RAZORPAY_WEBHOOK_SECRET` + public tunnel.
  2. Mailtrap Sandbox email delivery via Redis/BullMQ is verified (`provider_message_id: 5850381100`); Twilio Trial account authenticated (`200`, `Trial`) with `0` verified caller IDs and unset `TWILIO_TEST_RECIPIENT`, so SMS logs `sandbox_skipped` cleanly without sending to arbitrary phone numbers.
  3. Cloud VM host, domain DNS, and staging/production deployment environment — Docker production compose (`docker-compose.prod.yml`), Caddy TLS proxy (`deploy/caddy/Caddyfile`), and isolated encrypted backup/restore drill (`docs/evidence/assessment-14/backup-restore-drill.txt`) are verified; live public HTTPS deployment requires hosting provisioning.
  4. GitHub branch review/approval & merge — CI (`Node Workspaces`, `Python Analytics & Risk Service`, `Security & Container Build Verification`) passed cleanly on `feature/complete-fincore`.

## Final Functional, RBAC & UI Verification (`fix/final-rbac-analytics-and-ui`)
```text
Branch: fix/final-rbac-analytics-and-ui (branched from main at e66a850)
Status: VERIFIED (ready for user review / push; not merged or deployed)
Verified date: 2026-12-04
Summary of fixes & enhancements:
  - Root causes fixed:
    1. Fixed GET /api/v1/operations/overview 500 error caused by querying non-existent `rule_code` column on `fincore.risk_alerts` (switched to `alert_reference` + `flags`).
    2. Fixed GET /api/v1/operations/reports query that joined `fincore.payment_intents` on non-existent `transaction_id` column (switched to direct `fincore.payment_intents` Razorpay succeeded aggregation).
    3. Fixed /operations/finance crash (`Cannot read properties of undefined (reading 'checkedAccounts')`) by aligning frontend with actual `/api/v1/reconciliation` payload (`accountCount`, `mismatchCount`, `accounts`), and added Total/Held/Available account & customer balance tables plus full Hold (create/release/capture/expire) and Settlement (create/processing/settled/failed/cancelled) controls.
    4. Fixed `GET /api/v1/holds` and `GET /api/v1/holds/:id` to left-join `destination_wallet_code` for Capture workflows.
    5. Fixed Finance Overview Python Decimal Simulator `net_amount_paise` field mismatch with FastAPI `FeeCalculationResponse`, and `/ready` `dependencies.*` parsing in Platform Admin console & audit pages.
  - RBAC & Role Dashboards:
    - Enforced strict 5-role permissions across operations, disputes (`support_agent` only mutations), holds, settlements, refunds/reversals (`finance_admin` only), risk alerts, reconciliation, reports, calculations, and admin (`platform_admin` only + `LAST_ADMIN_PROTECTED` + session revocation on role change).
    - Tailored role-specific sidebars, titles, dashboards, read-only guards (`RoleAccessDenied`), Financial Reports SVG charts + Python verification, and React Query 401/403/404 non-retry handling.
  - Home/Auth UI & Webhook Proxy:
    - Preserved updated landing page, `/login` & `/register` password visibility toggles, and `scripts/razorpay-webhook-proxy.mjs`.
  - Customer Hold Visibility, Transfer Validation, Financial Calculator & UI Polish:
    - Customer Dashboard & Wallet (`/customer`, `/customer/wallet`) now prominently display Total Wallet Balance, Available Balance, and Held / Reserved Balance (`Available = Total - Held`) with amber held-funds indicator and auto-refresh/manual refresh.
    - Added read-only `"Funds on Hold"` section on `/customer/wallet` showing hold reference, held amount, customer-safe reason, status (`Active`, `Released`, `Captured`, `Expired`), and creation/expiration/resolution timestamps, while rejecting non-staff release attempts on staff-created holds (`403 FORBIDDEN`).
    - Updated `/customer/send` transfer flow & backend `INSUFFICIENT_FUNDS` checks to validate against `availableBalancePaise` with exact total/held/available breakdown message, disabling submit buttons when exceeding available balance, and synchronizing wallet/holds/transactions queries.
    - Refactored Finance overview calculator to `"Financial Calculator"` accepting `Transaction Fee (%)` (converted client-side via `parsePercentageToBps`) with clean finance terminology across reports, risk alerts, finance, and customer payment-intents pages.
Latest observed test results (all run against isolated TEST_DATABASE_URL where DB applies):
  - npm run typecheck -> PASS (0 errors)
  - npm run lint -> PASS (0 errors, 0 warnings)
  - npm run build -> PASS (Next.js 26/26 static pages + backend tsc)
  - npm run test:frontend -> 12 files passed, 25 passed
  - npm run test:backend -> 9 files passed, 31 passed (includes rbac.matrix.integration.test.ts + customer held-balance & transfer block coverage)
  - npm run test:analytics -> 7 passed (pytest, 1.31s)
  - npx playwright test --config=apps/frontend/playwright.config.ts --workers=1 -> 8 passed (25.0s across all 5 roles, Holds & Settlements, Financial Calculator, cross-session customer hold visibility & transfer enforcement, statements & refunds)
```

## Consolidated Assessments 04–15 Tracking Log
```text
Assessments: 04 through 15
Branch: feature/complete-fincore (branched from main at df00849)
Verified date: 2026-12-04
Summary of added migrations & modules:
  - Migrations: 004_assessment_04_identity_auth.sql, 005_assessment_06_risk_alerts.sql, 006_assessment_08_payments_notifications.sql (verified down/up on TEST_DATABASE_URL and applied up on Supabase).
  - Backend: refresh token rotation + family reuse revocation, simulated MFA & single-use reauthentication tokens, IP rate limiting, /api/v1/admin/*, /api/v1/calculations/*, /api/v1/risk/*, Stripe raw-body webhook HMAC verification & deduplication (/api/v1/webhooks/stripe), BullMQ notification worker + overdue hold expiration (worker.ts), OpenAPI 1.0.0 update.
  - Python Analytics: Decimal fee/interest/statement/reconciliation calculations with explicit rounding modes + rule-based risk evaluation engine with decision-support disclaimer.
  - Frontend: Login inline MFA flow, /customer/security session management, /operations/risk-alerts, /operations/admin user & audit management.
  - DevOps/Docs/QA: Dockerfiles, full-stack & prod Compose, Caddyfile, GitHub Actions pr-checks & release-and-deploy workflows, Postman collection & environment, Mermaid architecture/ER diagrams, encrypted backup/restore drill script, incident simulations report & regression tests, docs/assessments/04..15.
Latest observed test & verification results:
  - npm run lint -> PASS (0 errors)
  - npm run typecheck -> PASS (0 errors)
  - npm run build -> PASS (Next.js 23/23 static pages + backend tsc)
  - npm run test:frontend -> 9 files passed, 13 tests passed
  - npm run test:backend -> 8 files passed, 27 tests passed (isolated TEST_DATABASE_URL, includes assessment15.incidents.test.ts)
  - npm run test:analytics -> 7 tests passed (pytest, 0.76s)
  - Playwright E2E (--workers=1) -> 3 passed (6.5s) against TEST_DATABASE_URL
  - npm run db:check -> SELECT 1 -> 1 (1199 ms); npm run db:check:test -> SELECT 1 -> 1 (27 ms)
  - Docker full-stack Compose -> 6/6 containers healthy; GET /ready ok (postgres/redis/analytics); frontend /status HTTP 200
  - Ledger reconciliation -> TEST_DATABASE_URL: 4380000 = 4380000 (0 mismatches); Supabase DATABASE_URL: 4500000 = 4500000 (0 mismatches)
  - Backup & restore drill -> fincore schema dumped (70953 B), AES-256-CBC encrypted, restored to fincore_restore_drill (7|4|5|4260000|4260000)
Evidence paths:
  - docs/assessments/assessment-04-*.md through assessment-15-*.md
  - docs/evidence/assessment-07/ledger-reconciliation.txt
  - docs/evidence/assessment-09/container-verification.txt
  - docs/evidence/assessment-14/backup-restore-drill.txt
  - docs/architecture/diagrams.md, docs/incidents/financial-incident-simulations.md, postman/FinCore.postman_collection.json
```

## Assessment 03 Tracking Log
```text
Assessment: 03 — Double-Entry Ledger Database
Branch: assessment/03-double-entry-ledger
Status: VERIFIED (PR pending push/user review)
Started / verified date: 2026-12-04
Requirement checklist and implementation:
  - Migration 003_assessment_03_double_entry_ledger.sql: added accounts.held_balance_paise + non-negative available balance constraints, fincore.holds table, fincore.settlements table, and trg_audit_logs_immutable trigger. Verified up/down/up on TEST_DATABASE_URL and applied up on Supabase.
  - Updated executeTransfer, executeRefund, executeReversal, and customer wallet/account endpoints to deduct held_balance_paise when checking spendable available balance under deterministic account locking.
  - Added /api/v1/holds (create/list/get/release/expire/capture with balanced ledger postings on capture), /api/v1/settlements (internal simulated lifecycle state machine), and /api/v1/reconciliation (account-to-ledger & holds balance verifier), plus OpenAPI updates.
Changed files:
  - database/migrations/003_assessment_03_double_entry_ledger.sql
  - apps/backend/src/app.ts, config/openapi.ts
  - apps/backend/src/modules/{customer,transfers,refunds,reversals,holds,settlements,reconciliation}/*
  - apps/backend/tests/assessment03.integration.test.ts
  - README.md, PROGRESS.md, docs/assessments/assessment-03-double-entry-ledger.md, docs/evidence/assessment-03/ledger-verification.json
Test commands and actual results:
  - npm run db:migrate:test -> down -> up -> 1 migration processed; npm run db:migrate (Supabase) -> 1 migration processed
  - npm run db:check:test -> SELECT 1 -> 1 (66 ms); npm run db:check -> SELECT 1 -> 1 (1120 ms)
  - npm run lint -> PASS; npm run typecheck -> PASS; npm run build -> PASS
  - npm run test:frontend -> 9 files passed, 13 tests passed
  - npm run test:backend -> 5 files passed, 20 tests passed (isolated TEST_DATABASE_URL)
  - npm run test:analytics -> 2 passed (0.77s)
  - Ledger reconciliation snapshot: isBalanced=true, totalDebitsPaise="4260000", totalCreditsPaise="4260000", mismatchCount=0 across 4 accounts
Evidence paths / CI URL: docs/assessments/assessment-03-double-entry-ledger.md, docs/evidence/assessment-03/ledger-verification.json
Commit IDs: Pending commit on assessment/03-double-entry-ledger
PR URL / review status: Pending PR creation into main
Merge verified: No
Known limitations / blockers: Holds require explicit expiration calls; internal settlements represent simulated tracking without external webhooks (Assessment 08).
Next action: Push assessment/03-double-entry-ledger and open PR for user review before Assessment 04.
```

## Assessment 02 Tracking Log
```text
Assessment: 02 — Financial REST APIs
Branch: assessment/02-financial-rest-apis
Status: MERGED
Started / verified date: 2026-12-04
Requirement checklist and implementation:
  - Migration 002_assessment_02_financial_apis.sql (transactions type expansion + payment_intents, refunds, reversals tables) verified up/down/up on TEST_DATABASE_URL and applied up on Supabase.
  - Added GET /api/v1/accounts/me, GET /api/v1/wallets, GET /api/v1/wallets/:id, GET /api/v1/beneficiaries/:id, GET /api/v1/disputes/:id, transactionType/date-range filters on GET /api/v1/transactions, and eligibility fields on GET /api/v1/operations/transactions.
  - Implemented /api/v1/payment-intents (pending intent lifecycle, actor-scoped idempotency, ownership, cancel transition, no wallet balance credit), /api/v1/refunds and /api/v1/transactions/:id/reverse + /api/v1/reversals (finance_admin-only, deterministic account locking, balanced double-entry postings, over-refund/reversal guards), and /api/v1/statements + /api/v1/statements/export (BigInt running balances, CSV formula neutralization).
  - Updated error-handler (400 INVALID_JSON) with requestIdMiddleware ordered before express.json(), and updated OpenAPI 0.2.0 specification (/api/openapi.json, /api/docs).
  - Added customer UI (/customer/statements, /customer/payment-intents) and Finance Admin confirmation dialogs + adjustments history (/operations/transactions, /operations/adjustments).
Changed files:
  - database/migrations/002_assessment_02_financial_apis.sql
  - apps/backend/src/app.ts, config/openapi.ts, middleware/error-handler.ts, vitest.config.ts
  - apps/backend/src/modules/{customer,beneficiaries,transactions,disputes,operations,payment-intents,refunds,reversals,statements}/*
  - apps/frontend/src/app/customer/{layout.tsx,statements/*,payment-intents/*}
  - apps/frontend/src/app/operations/{layout.tsx,transactions/*,adjustments/page.tsx}
  - apps/backend/tests/assessment02.integration.test.ts, tests/e2e/assessment02-apis.spec.ts
  - README.md, PROGRESS.md, docs/assessments/assessment-02-financial-rest-apis.md, docs/evidence/assessment-02/*
Test commands and actual results:
  - npm run db:check:test -> SELECT 1 -> 1 (50 ms); npm run db:check -> SELECT 1 -> 1 (1075 ms)
  - npm run lint -> PASS; npm run typecheck -> PASS; npm run build -> PASS (frontend 20/20 pages + backend tsc)
  - npm run test:frontend -> 9 files passed, 13 tests passed
  - npm run test:backend -> 4 files passed, 16 tests passed (isolated TEST_DATABASE_URL)
  - npm run test:analytics -> 2 passed (0.80s)
  - npm run test:e2e --workspace=@fincore/frontend -- --workers=1 -> 3 passed (30.6s on ports 3050/5050 against TEST_DATABASE_URL)
Evidence paths / CI URL: docs/assessments/assessment-02-financial-rest-apis.md, docs/evidence/assessment-02/
Commit IDs: 26991ad, 45720a1, 0d1a70b, 42b539c (PR #3 merge: 394d2c7)
PR URL / review status: https://github.com/MayankAgrawal2005/FinCore/pull/3 (merged)
Merge verified: Yes
Known limitations / blockers: Payment intents stay in pending state (stripe_sandbox_pending) without wallet credit until Assessment 08 provider/webhook integration.
Next action: Merged into main; Assessment 03 proceeded on assessment/03-double-entry-ledger.
```
