# Assessment 11 — Secure Financial CI/CD

## Objective
Provide automated PR and release CI/CD workflows running linting, type checking, Node & Python test suites, dependency vulnerability scans, secret pattern checks, Docker image builds, container vulnerability scanning (`Trivy`), versioned checksum artifacts, and staging/rollback gates.

## Workflows & Scans
- [pr-checks.yml](../../.github/workflows/pr-checks.yml): Runs `node-services` (Postgres 16 + Redis 7 services, `lint`, `typecheck`, `test:backend`, `test:frontend`, `build`), `python-analytics` (`pytest` + `pip-audit`), and `security-and-container-scan` (`npm audit`, live-key/private-key grep check, multi-service Docker builds, Trivy container scan).
- [release-and-deploy.yml](../../.github/workflows/release-and-deploy.yml): Triggered on `v*.*.*` release tags or `workflow_dispatch`, generating SHA-256 build checksum manifests, artifact uploads, environment approval gate, Compose validation, and rollback instructions.
- Local dependency audits verified: Python `pip-audit` reports `0` known vulnerabilities after Phase 00 upgrades; remaining Node dev/major advisories (e.g., Next 16 / Zod 4 / Vitest 5 / node-pg-migrate 9) are documented transparently without breaking major upgrades.
