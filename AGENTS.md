# FinCore — AI Agent Instructions

## 1. Read before every task
- Read `REQUIREMENTS.md` (the original Orion LMS handbook), this file, and `PROGRESS.md` in full. Inspect the existing repository, current Git branch, and working tree before editing.
- `REQUIREMENTS.md` is the source of truth for mandatory requirements. This file records implementation choices and workflow, not new company requirements. Do not silently change the handbook. Flag conflicts and get approval for substitutions requiring evaluator approval.
- Build only the requested setup or current assessment. This is an educational assignment with simulated money and synthetic users, not a production banking product. Do not implement real payments, live financial credentials, real KYC, extra business modules, or unnecessary architecture.
- Work incrementally. Prefer the simplest maintainable implementation that satisfies the handbook. No fake functionality, fabricated test results, evidence, approvals, or commits. Report mocks and limitations explicitly. AI usage is subject to cohort policy.

## 2. Agreed stack and architecture
| Layer | Choice |
|---|---|
| Frontend | React, Next.js App Router, TypeScript, Tailwind CSS; shadcn/ui as useful; TanStack Query; React Hook Form + Zod |
| Core API | Node.js LTS, Express, TypeScript, Zod; modular REST API under `/api/v1` |
| Database | Supabase-managed PostgreSQL; `pg` + `node-pg-migrate`; separate local PostgreSQL for isolated tests/container demonstration |
| Python | Python 3, FastAPI, Pydantic, Decimal, pytest, HTTPX |
| Authentication | Express-owned JWT access tokens, revocable rotating refresh sessions, bcrypt password hashes, simulated MFA and transaction confirmation/reauthentication |
| Jobs/cache | Redis, BullMQ, separate worker process |
| Integrations | Stripe test/sandbox only; Mailtrap Email Sandbox; Twilio test credentials (simulated SMS, no real delivery) |
| Tests | Vitest, React Testing Library, Supertest, pytest, HTTPX, Playwright |
| Docs | OpenAPI/Swagger, Postman, Mermaid diagrams, Markdown |
| DevOps | Git/GitHub, Docker Compose, GitHub Actions; planned cloud VM with Caddy HTTPS reverse proxy; hosting provider to be chosen |

Use a single repository and npm workspaces for Node apps. Express owns business records and authorizes all access; Next.js consumes Express endpoints. FastAPI is a bounded internal calculation/analytics service; no direct ledger writes. Redis is not the source of financial truth. Use one currency (INR simulated), integer paise in PostgreSQL with safe integer handling (BigInt or decimal strings, never unsafe JS number conversions), and Python Decimal for calculations. Document rounding choices. Prefer one customer layout and one staff layout with role-specific navigation.

## 3. Repository layout
```text
FinCore/
  apps/
    frontend/
    backend/
      src/{config,database,middleware,modules,workers,utils}/
    analytics/
      app/
      tests/
      requirements.txt
  database/{migrations,seeds}/
  tests/e2e/
  docs/{assessments,evidence,architecture,incidents}/
  postman/
  scripts/
  .github/{workflows,pull_request_template.md}
  package.json
  package-lock.json
  docker-compose.yml
  .env.example
  .gitignore
  README.md
  REQUIREMENTS.md
  AGENTS.md
  PROGRESS.md
```
Add files only when needed. Production Compose and Caddy config are later deployment deliverables. Do not create nested Git repositories. Keep the original three Markdown files at the root.

## 4. Setup scope (before Assessment 01)
- Inspect installed Node/npm, Python, Git, Docker/Compose. Use mutually compatible supported versions; record actual versions. Ask the user for OS-level installation or credentials if required. Do not silently install system software or upgrade globally.
- Scaffold Next.js, Express and FastAPI, with a Python virtual environment and reproducible dependency declarations/lockfiles. Set local ports: frontend 3000, Express 5000, FastAPI 8000; local Redis 6379 and isolated PostgreSQL host port 5433 if used.
- Provide health and readiness endpoints, safe configuration validation, centralized errors/request IDs, basic health tests, and a minimal frontend service-status page. No full financial dashboards yet.
- Configure `pg` pool, migration tooling, explicit local/test/cloud configuration and a `SELECT 1` connectivity check. Use a dedicated application schema/least-privilege runtime role as practical; do not expose finance tables via public Supabase Data API. Cloud development DB is Supabase; test DB must be isolated. Direct connection if IPv6 works, otherwise Supabase Session Pooler on port 5432. Verify TLS using the provider CA; never set `rejectUnauthorized: false` or disable certificate verification to bypass errors.
- Create `.env.example` with placeholders, ignore real `.env*` except examples, credentials, private keys, `.venv`, node_modules, build/test outputs. No secrets in source, logs, prompts, docs or frontend env. Database URL and secrets are server-only. User enters real credentials locally; never ask them to paste secrets in chat. Do not run migrations against an unknown/shared/live database or perform destructive reset. Setup should not create substantive domain schema, beyond migration metadata if necessary.
- Local Compose for Redis and optional isolated PostgreSQL. Add smoke tests and minimal PR CI for installed services. Full containerization, security scanning and deployment come later.
- Update README with actual PowerShell-compatible installation, env, startup and test commands. Record verified results or blockers in PROGRESS.md; don't claim setup passes if prerequisites are missing.

## 5. Assessment execution and dependency rule
Complete assessments 01–15 in handbook order, on separate branches. Do not implement all 15 in one prompt/branch. Some requirements are dependencies of earlier assessments: Assessment 01 needs working server-side behavior, although the dedicated API, database and auth assessments follow. Build only the minimum real vertical slice of schema/migrations, authorization, ledger-safe operations and API needed to demonstrate the current assessment. Reuse and harden it later; never create frontend-only fake transfers or insecure temporary shortcuts. A foundational feature may be introduced earlier but its owning assessment remains incomplete until all its criteria and evidence are verified. If an assessment cannot genuinely meet its acceptance criteria, mark it blocked/incomplete; do not call it done or merge it as complete. Resolve real prerequisites in the current scope or agree on a documented scope exception with the evaluator.

## 6. Git workflow — mandatory for every assessment
The user wants 15 real assessment-specific feature branches and 15 pull requests into `main`, plus a separate setup history. Do not create synthetic history, backdate commits, bulk commit the whole project and split it afterward, or claim work/reviews not done.

### Bootstrap
- Initialize `main` once if repository is empty. Add the three instruction files and a safe `.gitignore`, commit `docs: initialize FinCore project instructions`.
- User creates an empty GitHub repository and supplies its URL locally; verify remote, authenticate through standard Git tooling. Push initial `main` once with permission.
- Create `chore/00-project-setup` from up-to-date `main`; setup work goes there, with actual commits and a PR. Verify and merge, then sync local main before Assessment 01. If remote is not ready, work locally and report the blocker.
- Set up main branch protection as early as supported: PR-only changes, passing available CI checks, no force-push, review where available. If repo plan or solo work prevents genuine reviewer approval or enforcement, document it and request evaluator guidance; never fabricate reviews or falsely claim branch protection.

### Repeat for each assessment
1. Ensure clean working tree; `git switch main`; `git pull --ff-only origin main`.
2. `git switch -c <assessment-branch>` using names in PROGRESS.md. If branch exists, inspect and resume instead of recreating.
3. Implement only the assessment and necessary dependencies. Run applicable tests, lint/build, inspect diff and secret exposure. Keep existing tests passing.
4. Create/update `docs/assessments/NN-<slug>.md` with objective, checklist mapping, setup/demo, design, tests, actual evidence paths and limitations. Record real output or CI links in `docs/evidence/` (sanitize logs).
5. Update PROGRESS.md with verified status and pending items. Use meaningful commits as work progresses (`feat:`, `test:`, `docs:`, `fix:`, `ci:`, `chore:`). Never use `git add .` blindly; inspect staged diff. Do not commit secrets, generated dependency/build output, or unrelated changes.
6. With user authorization, push only the current branch: `git push -u origin <assessment-branch>`. Prepare PR title `Assessment NN — <name>` and a concise acceptance/test/evidence checklist. User creates/reviews PR into main (or explicitly authorizes agent to do so). Keep PR open if tests/criteria are not satisfied. No agent auto-merge without user approval.
7. After real checks and applicable review, merge using GitHub's merge-commit option where available to preserve meaningful history. Then `git switch main` and `git pull --ff-only origin main`. Verify the merge and record the PR URL/status in the next authorized tracking commit (or final closeout for Assessment 15). Never directly push assessment changes to protected main. Do not start next assessment until user approves.

Keep commits truthful; do not amend or rewrite published history without explicit approval. No force-push, destructive checkout, reset, cleanup, deployment, provider account creation or paid action without permission. Use a genuine hotfix PR and release tag in Assessment 10. Assessment 11 expands CI/CD and Assessment 14 demonstrates deployment and restore.

## 7. Financial correctness (non-negotiable from first money feature)
- Use balanced double-entry postings for all funding, transfers, refunds and reversals, including seed data. No arbitrary balance updates. Define account normal balance conventions and reconcile any cached balance to ledger entries.
- Use one PostgreSQL transaction for each financial posting and deterministic account row locking. Check available funds after locks; no negative available balances. Represent holds separately; settle/release atomically. Enforce valid references, positive amounts, currency, unique keys, immutable posted entries and database-enforced balanced posting at commit (e.g., deferred constraint trigger). No UPDATE/DELETE of posted ledger rows through runtime role; reversals append compensating entries and reference the original.
- Scope idempotency keys by actor and action; fingerprint requests; same key/same payload returns same outcome, changed payload conflicts. Atomically persist operation and idempotency record. Unique provider event IDs; validate signatures over raw payload before processing; handle event retries, out-of-order states and failures without double credits/debits.
- All user, role and resource authorization is server-side. Hash credentials, keep refresh secrets hashed at rest, expire/revoke sessions and challenge tokens; rate-limit auth/sensitive endpoints. Simulated MFA is clearly labelled; do not deploy fixed universal OTP or bypass. Validate untrusted input, use parameterized SQL, safe errors, bounded pagination, secure cookies/CSRF protections when applicable, explicit transaction state transitions and audit logs. Never log credentials, tokens or financial secrets.
- Jobs are retry-safe, with bounded retry/backoff, timeouts, failed-job evidence and recovery path; ensure notifications cannot roll back a committed transfer or cause a duplicate posting. Risk scoring is rule-based decision support, not fraud proof. Only use synthetic data and test-provider keys. Explicitly reject live payment mode.

## 8. Definition of done and reporting
For each assessment, verify original objective plus every applicable handbook checklist, acceptance criterion and required evidence. Run real main success, invalid input, authorization/boundary and failure-path tests; add concurrency/idempotency tests where relevant. Use isolated databases; never run tests that reset the cloud development database. Record exact commands, outcomes and limitations. UI must be connected to real authorized backend endpoints with loading/empty/error states; no dead buttons represented as complete. Apply accessibility and responsive design. Keep API contracts/README current. Add structured logs, request IDs, health/readiness, metrics and graceful shutdown progressively as required.

For each task report: current branch; changed files; implemented scope; commands and actual test results; evidence paths; blockers/known limitations; proposed commits/PR and user actions; next assessment only after approval. Do not say 'all tests pass' without running them. Do not mark status MERGED without verifying actual GitHub merge. No fabricated screenshots, CI runs, review or restore evidence.

## 9. Final completion
Meet all 15 assessments and capstone challenge (concurrent transfers, duplicate payment webhooks, failed settlement and reversal with ledger invariants). Include incident timelines, root cause, fixes, regression tests and proof of recovery. Provide repository/live/API URLs, README, diagrams, OpenAPI/Postman, test results, Docker configs, CI evidence, HTTPS and backup/restore evidence, demonstration and limitations. Separate staging, test and demo-deployment configuration; no real data. Learner must be able to explain and modify implementation in live review.
