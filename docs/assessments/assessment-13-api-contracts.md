# Assessment 13 — Financial API Contracts

## Objective
Provide authoritative OpenAPI 3.0.3 / Swagger API documentation and a Postman collection + environment template covering authentication, RBAC, transaction lifecycles, double-entry semantics, idempotency keys, standardized errors (`code`, `message`, `requestId`), raw-body webhook HMAC signatures, pagination, CSV exports, and sandbox setup.

## Deliverables
- [openapi.ts](../../apps/backend/src/config/openapi.ts) (served dynamically at `/api/openapi.json` and `/api/docs`)
- [FinCore.postman_collection.json](../../postman/FinCore.postman_collection.json)
- [FinCore.postman_environment.json](../../postman/FinCore.postman_environment.json) (placeholders only — zero real secrets)

## Verification
- Verified OpenAPI `/api/openapi.json` HTTP 200 and full path registry against running Express server.
