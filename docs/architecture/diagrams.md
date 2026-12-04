# FinCore Architecture & Data-Flow Diagrams

## 1. System Architecture Diagram

```mermaid
flowchart LR
    U["Customer / Operations Browser"] -->|HTTPS / TLS via Caddy| FE["Next.js 15 App Router (Frontend :3000)"]
    FE -->|REST JSON + Cookies + CSRF| BE["Express TypeScript Core API (:5000)"]
    BE -->|Verified TLS Pool| PG["Supabase PostgreSQL (fincore schema)"]
    BE -->|Decimal Math & Risk Rules HTTP| PY["FastAPI Analytics Service (:8000)"]
    BE -->|BullMQ Job Enqueue| RD["Redis (:6379)"]
    WK["BullMQ Background Worker"] -->|Dequeues Jobs| RD
    WK -->|Sandbox Delivery Logs| PG
    WK -->|Email Sandbox| MT["Mailtrap Sandbox API"]
    WK -->|SMS Test API| TW["Twilio Test API"]
    ST["Stripe Test Mode / Webhooks"] -->|Signed Raw-Body Webhook| BE
```

## 2. Database Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ REFRESH_SESSIONS : "authenticates"
    USERS ||--o{ MFA_CHALLENGES : "verifies"
    USERS ||--o{ CUSTOMER_PROFILES : "profile"
    USERS ||--o| WALLETS : "owns"
    ACCOUNTS ||--|| WALLETS : "backs"
    WALLETS ||--o{ TRANSACTIONS : "transfers"
    TRANSACTIONS ||--|{ LEDGER_ENTRIES : "double-entry"
    ACCOUNTS ||--o{ LEDGER_ENTRIES : "debit/credit"
    ACCOUNTS ||--o{ HOLDS : "reserves"
    TRANSACTIONS ||--o| SETTLEMENTS : "internal lifecycle"
    TRANSACTIONS ||--o{ REFUNDS : "refunds"
    TRANSACTIONS ||--o| REVERSALS : "reverses"
    PAYMENT_INTENTS ||--o{ WEBHOOK_EVENTS : "deduplicates"
    TRANSACTIONS ||--o{ RISK_ALERTS : "flags"
    USERS ||--o{ AUDIT_LOGS : "immutable trail"
```

## 3. Financial Payment & Transfer Data-Flow Diagram

```mermaid
flowchart TD
    A["1. Customer creates Payment Intent"] --> B["Stripe Test Mode / Sandbox Payment"]
    B --> C["Signed Webhook delivered to /api/v1/webhooks/stripe"]
    C --> D{"HMAC-SHA256 Raw Body Valid?"}
    D -- No --> E["Reject 400 INVALID_WEBHOOK_SIGNATURE"]
    D -- Yes --> F{"(provider, event_id) already processed?"}
    F -- Yes --> G["Return 200 duplicate=true (0 ledger change)"]
    F -- No --> H["Lock accounts FOR UPDATE + insert balanced Debit/Credit ledger_entries"]
    H --> I["Commit PostgreSQL TX + enqueue BullMQ Notification"]
    I --> J["Worker sends Mailtrap/Twilio sandbox notification (failure never retries TX)"]
```
