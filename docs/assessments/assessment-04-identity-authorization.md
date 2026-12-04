# Assessment 04 — Financial Identity and Authorization

## Objective
Extend authentication with rotating refresh sessions (`fincore.refresh_sessions`), token reuse detection, session revocation, simulated MFA (`fincore.mfa_challenges`), sensitive-action reauthentication, rate limiting, and server-side RBAC across all five roles (`customer`, `support_agent`, `operations_analyst`, `finance_admin`, `platform_admin`).

## Design & Controls
- **Sessions & Refresh Rotation:** Access JWTs carry `sid` validated against `fincore.refresh_sessions`. Refresh tokens are stored SHA-256 hashed (`token_hash`) in HttpOnly cookies (`fincore_refresh`); replaying a revoked token revokes the entire `family_id`.
- **Simulated MFA & Reauthentication:** Random single-use 6-digit OTP challenges (`SHA-256` hashed, 5-min expiry, max 5 attempts) and `POST /api/v1/auth/reauthenticate` mint single-use action verification tokens consumed via `x-reauth-token` on transfers, refunds, and reversals when MFA is enabled.
- **UI & Admin Routes:** Added `/customer/security`, login MFA OTP verification, `/operations/admin`, and `GET /api/v1/operations/customers` for authorized Support Agents.

## Verification & Evidence
- Verified in [assessment04.integration.test.ts](../../apps/backend/tests/assessment04.integration.test.ts) against isolated `TEST_DATABASE_URL` (`004_assessment_04_identity_auth.sql` tested up/down/up locally and applied to Supabase).
