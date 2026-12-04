# Assessment 14 — Secure Deployment and Recovery

## Objective
Prepare reproducible multi-environment deployment configurations (`.env.example`, `.env.staging.example`, `.env.production.example`), HTTPS reverse proxy via Caddy (`deploy/caddy/Caddyfile`), isolated internal container networking (`docker-compose.prod.yml`), and encrypted database backup + isolated restore drill verification (`scripts/backup-restore-drill.ps1`).

## Deployment & Recovery Architecture
- **HTTPS & Security Headers:** [Caddyfile](../../deploy/caddy/Caddyfile) enforces TLS, HSTS (`max-age=31536000`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and reverse-proxies `/api/*`, `/health`, and `/ready` to `backend:5000` and UI traffic to `frontend:3000`.
- **Database Access Isolation:** Internal services (`analytics`, `redis`) bind only to the private Docker bridge network with zero public host ports; production PostgreSQL runs over TLS (`DATABASE_SSL_MODE=verify-full`) on Supabase.
- **Encrypted Backup & Restore Drill:** [backup-restore-drill.ps1](../../scripts/backup-restore-drill.ps1) performs `pg_dump` -> AES-256-CBC encryption + SHA-256 checksum -> isolated restore into `fincore_restore_drill` -> verifies row counts & ledger invariant (`SUM(debit) = SUM(credit)`).

## Pending External Infrastructure
- Public VM host, domain DNS pointing to the VM, and production hosting approvals are outside local workspace credentials; deployment configs and local isolated encrypted backup/restore drills are verified and recorded in [docs/evidence/assessment-14/](../evidence/assessment-14/).
