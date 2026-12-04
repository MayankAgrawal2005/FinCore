# Assessment 09 — Containerized Financial Stack

## Objective
Containerize Next.js frontend, Express API backend, BullMQ background worker, FastAPI analytics service, Redis, and isolated local PostgreSQL with multi-stage non-root Dockerfiles, private Docker network (`fincore_net`), health checks, persistent storage, and reproducible startup.

## Deliverables
- [apps/frontend/Dockerfile](../../apps/frontend/Dockerfile) (non-root `node`, port `3000`, `/status` healthcheck)
- [apps/backend/Dockerfile](../../apps/backend/Dockerfile) (non-root `node`, shared image for Express `:5000` API and BullMQ `worker.js`)
- [apps/analytics/Dockerfile](../../apps/analytics/Dockerfile) (non-root `appuser`, port `8000`, `/health` healthcheck)
- [docker-compose.yml](../../docker-compose.yml) (default `redis` + `postgres-test` bound to `127.0.0.1`; `--profile full-stack` builds and launches all 6 containers)
- [docker-compose.prod.yml](../../docker-compose.prod.yml) (HTTPS Caddy proxy + internal-only `analytics`, `redis`, `backend`, `worker`, `frontend`; managed Supabase PostgreSQL)

## Verification
- Verified full-stack container image builds and running status (`docker compose --profile full-stack`) recorded in [docs/evidence/assessment-09/](../evidence/assessment-09/).
