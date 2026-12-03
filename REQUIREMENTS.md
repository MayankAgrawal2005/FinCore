**PROJECT 02**

**FinCore**

**Digital Wallet, Ledger & Payment Processing Platform**

*FinTech / Digital Banking*



| **Assessment level**    | Advanced / Very Difficult                                               |
| ----------------------- | ----------------------------------------------------------------------- |
| **Mandatory exercises** | 15 hands-on assessments                                                 |
| **Submission standard** | Working implementation, tests, documentation, and demonstrable evidence |



**Learner Project Scope & Assessment Handbook**

Version 1.0  |  Prepared for Orion LMS



# 1. Project Overview

Build a simulated digital finance platform where customers create accounts and wallets, add beneficiaries, transfer simulated funds, review statements, and raise disputes. Operations staff investigate suspicious activity and reconcile payment-provider events. No real funds or banking credentials may be used.

# 2. Business Users and Core Modules

Expected user roles:

- Customer
- support agent
- operations analyst
- finance administrator
- platform administrator

Core modules to be delivered:

- Customer profiles
- wallets/accounts
- beneficiaries
- double-entry ledger
- transfers
- payment intents
- refunds/reversals
- disputes
- reconciliation
- risk alerts
- statements
- audit trail.

# 3. Learning Outcomes

- Translate a real business problem into a maintainable software architecture and a set of verifiable requirements.
- Build a typed, responsive React/Next.js frontend and secure Node.js/Express REST APIs.
- Design PostgreSQL schemas, constraints, transactions, indexes, and migrations appropriate to the domain.
- Use Python and FastAPI for a clearly bounded processing, analytics, or integration service.
- Integrate external services safely using timeouts, retries, authentication, webhook verification, and idempotency.
- Containerize the system, collaborate through Git/GitHub, and automate quality checks and deployment with GitHub Actions.
- Prove correctness through unit, API, integration, end-to-end, security, and failure-path tests.
- Deploy and operate a working application, explain design trade-offs, and respond to production-style incidents.

# 4. Required Technology Stack

| **Layer**             | **Required tools**                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------- |
| **Frontend**          | React, Next.js App Router, TypeScript, Tailwind CSS or Material UI                           |
| **State and data**    | TanStack Query and/or Redux Toolkit; form validation with a suitable schema library          |
| **Core backend**      | Node.js, Express.js, REST APIs, modular service architecture                                 |
| **Python service**    | Python 3, FastAPI, Pydantic, pytest                                                          |
| **Database**          | PostgreSQL; ORM/query layer selected and justified by the learner                            |
| **Caching and jobs**  | Redis; BullMQ or a suitable Python job mechanism where appropriate                           |
| **Authentication**    | JWT/session approach, refresh/revocation, RBAC and resource-level authorization              |
| **Testing**           | Jest or Vitest, React Testing Library, Supertest, pytest, HTTPX, Playwright                  |
| **DevOps**            | Git, GitHub, Docker, Docker Compose, GitHub Actions                                          |
| **API documentation** | OpenAPI/Swagger and Postman collection                                                       |
| **Hosting**           | A cloud VM or managed hosting environment, DNS, HTTPS, reverse proxy, backups and monitoring |

# 5. Architecture and Engineering Expectations

Use a modular architecture. The Next.js application is the user interface; Express is the primary business API; FastAPI is a separate service for the domain-specific processing/analytics responsibility described in the assessments. PostgreSQL is the system of record. Redis may be used for caching and asynchronous jobs.

- Define service boundaries and document which service owns each data entity. Avoid duplicating authoritative business data across services.
- Validate all untrusted input on the server. Never rely on frontend-only checks for security or business rules.
- Use database transactions for operations that must succeed or fail together. Document concurrency-control decisions.
- Use consistent API response/error formats, pagination, filtering, request IDs, and versioning.
- Keep secrets out of source control. Commit only a safe .env.example with placeholder values.
- Make background jobs retry-safe and idempotent. Record failed jobs and provide a controlled recovery path.
- Include health/readiness endpoints, structured logs, meaningful metrics, and graceful shutdown behavior.
- Document trade-offs. A technically valid alternative is acceptable when the learner explains why it is appropriate.

# 6. Mandatory Hands-on Assessments

All 15 assessments below are mandatory. Complete each assessment, commit the implementation to the designated GitHub repository, run the required tests, and submit the evidence listed. A partial or mocked implementation must be clearly identified; it must not be presented as a completed production integration.

## Assessment 01 – Financial customer frontend

**Objective:&#x20;**&#x42;uild responsive customer and operations dashboards for balances, beneficiaries, transfers, transaction history, disputes, and financial reports. Clearly label simulated balances and show transaction states.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 02 – Financial REST APIs

**Objective:&#x20;**&#x49;mplement account, wallet, beneficiary, transfer, payment intent, refund, reversal, dispute, and statement APIs with strict validation and consistent error responses.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 03 – Double-entry ledger database

**Objective:&#x20;**&#x44;esign accounts, ledger entries, transactions, holds, settlements, and audit tables. Enforce immutable ledger entries, valid references, appropriate precision, and database constraints.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 04 – Financial identity and authorization

**Objective:&#x20;**&#x49;mplement secure sessions, MFA simulation, role-based operations access, transaction confirmation, sensitive-action reauthentication, and audit trails. Never store plaintext credentials.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 05 – Python financial calculations

**Objective:&#x20;**&#x49;mplement fee, interest, statement, and reconciliation calculations using Decimal rather than binary floating-point. Include rounding rules and boundary tests.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Include sample input/output, data validation, error handling, and a small performance or correctness benchmark.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 06 – FastAPI risk analytics

**Objective:&#x20;**&#x43;reate an analytics service for transaction velocity, unusual patterns, risk flags, and operations reporting using synthetic data. Explain that risk scores are decision support, not proof of fraud.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Include sample input/output, data validation, error handling, and a small performance or correctness benchmark.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 07 – Transfer consistency engine

**Objective:&#x20;**&#x49;mplement atomic double-entry transfers, balance checks, idempotency keys, transaction state transitions, and safe concurrent requests. Explain locking or optimistic concurrency choices.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 08 – Payment and notification integrations

**Objective:&#x20;**&#x49;ntegrate a payment provider in test mode plus email/SMS sandbox services. Verify signed webhooks, deduplicate events, and reconcile provider event IDs.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 09 – Containerized financial stack

**Objective:&#x20;**&#x44;ockerize frontend, API, analytics service, database, cache, and workers. Apply non-root execution, private networking, health checks, persistent storage, and secret injection.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Demonstrate reproducible configuration across local, staging, and production-like environments without committing secrets.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 10 – Git and change governance

**Objective:&#x20;**&#x4D;aintain reviewed changes for ledger and calculation logic, protected branches, migration reviews, semantic commits, and release tags. Demonstrate a safe hotfix workflow.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 11 – Secure financial CI/CD

**Objective:&#x20;**&#x42;uild pipelines with automated tests, dependency and secret scanning, image scanning, signed/versioned artifacts where available, staging validation, approvals, and rollback.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Demonstrate reproducible configuration across local, staging, and production-like environments without committing secrets.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 12 – Ledger and payment testing

**Objective:&#x20;**&#x54;est insufficient funds, duplicate requests, concurrent transfers, reversals, webhook replay, rounding boundaries, failed settlement, and ledger balance invariants.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 13 – Financial API contracts

**Objective:&#x20;**&#x44;ocument transaction lifecycle, ledger semantics, idempotency, error codes, webhook signatures, pagination, statement exports, and test-mode setup.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 14 – Secure deployment and recovery

**Objective:&#x20;**&#x44;eploy a simulated environment with HTTPS, restricted database access, encrypted backups, restore drills, monitoring, and separate test/staging/production configuration.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Demonstrate reproducible configuration across local, staging, and production-like environments without committing secrets.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.



## Assessment 15 – Financial incident simulation

**Objective:&#x20;**&#x49;nvestigate duplicate payment events, mismatched provider settlement, unbalanced ledger attempts, latency, and suspicious activity alerts. Submit timeline, root cause, corrective action, and proof of recovery.

### Learner implementation checklist

- Create the required implementation in the project repository using clear module boundaries and readable naming.
- Consider concurrency, duplicate requests/events, transaction boundaries, and safe retry behavior where relevant.
- Validate inputs and handle expected failures; do not expose stack traces, credentials, or sensitive data to end users.
- Add automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path.
- Record setup/configuration steps and explain important design decisions in the project documentation.

### Acceptance criteria

- The feature can be run and demonstrated from the documented setup instructions.
- The expected business behavior is enforced by the backend/service, not just simulated in the interface.
- Relevant automated tests pass and test results are included in the submission.
- The implementation handles invalid input and foreseeable failure conditions with useful, safe errors.
- The learner can explain the design, demonstrate the feature, and make a small requested change during review.

### Required evidence and deliverables

- Source code committed to the project GitHub repository with meaningful commit history.
- Assessment-specific README or documentation describing setup, design, and usage.
- Automated test files and a captured test run or CI result.
- Screenshots, short screen recording, API collection, logs, or live URL as appropriate to the assessment.

**Domain-specific challenge:&#x20;**&#x44;emonstrate concurrent transfers, duplicate payment webhooks, failed settlement, and reversal. The ledger must remain balanced, and retries must not debit or credit an account twice.



# 7. Domain-Specific Capstone Challenge

Demonstrate concurrent transfers, duplicate payment webhooks, failed settlement, and reversal. The ledger must remain balanced, and retries must not debit or credit an account twice.

The evaluator may introduce a controlled failure or edge case. The learner must reproduce the issue, inspect logs and data, identify the root cause, implement a fix, add a regression test, and explain how recurrence will be prevented.

# 8. Cross-Cutting Non-Functional Requirements

**Security:&#x20;**&#x45;nforce authorization server-side; validate input; protect secrets; use HTTPS in deployed environments; apply least privilege; avoid exposing sensitive records in logs.

**Reliability:&#x20;**&#x48;andle timeouts, retries, duplicate events, process restarts, and dependency outages. Do not retry non-idempotent actions blindly.

**Performance:&#x20;**&#x50;aginate large collections, index measured query patterns, avoid N+1 access, and provide evidence for significant optimization claims.

**Accessibility and usability:&#x20;**&#x55;se semantic controls, keyboard navigation, visible validation, loading/empty/error states, and responsive layouts.

**Maintainability:&#x20;**&#x55;se clear modules, typed contracts, linting/formatting, meaningful names, migration discipline, and documented configuration.

**Observability:&#x20;**&#x55;se structured logs, correlation/request IDs, health checks, actionable error reporting, and basic metrics.

**Data integrity:&#x20;**&#x55;se constraints, transactions, explicit state transitions, audit history for important changes, and backup/restore validation.

# 9. Submission Package

- GitHub repository URL with source code and commit history.
- Live application URL and API base URL, where deployment is required.
- README containing prerequisites, environment setup, migrations, seed data, local run, test, and deployment commands.
- Architecture diagram, database ER diagram, and service/data-flow diagram.
- OpenAPI/Swagger specification and Postman collection.
- Automated test suites and coverage/test execution report.
- Dockerfiles and Docker Compose configuration.
- GitHub Actions workflow files and CI/CD run evidence.
- Deployment notes, domain/HTTPS evidence, backup and restore evidence.
- Short demo recording or scheduled live demonstration, plus known limitations.

# 10. Evaluation and Scoring

Each assessment is scored out of 100 points using the same dimensions below. The complete project is scored out of 1,500 points. Evaluators should record evidence and feedback for every assessment; a high total does not automatically waive a critical security or data-integrity failure.

| **Dimension**                                 | **Points per assessment** |
| --------------------------------------------- | ------------------------- |
| **Functional correctness**                    | 30 points                 |
| **Architecture and technical implementation** | 25 points                 |
| **Code quality and maintainability**          | 15 points                 |
| **Testing and error handling**                | 15 points                 |
| **Documentation and demonstration**           | 15 points                 |

**Total:&#x20;**&#x31;00 points per assessment × 15 assessments = 1,500 points per project.

## Suggested performance bands

| **Score**     | **Interpretation**             |
| ------------- | ------------------------------ |
| **90–100%**   | Exceptional                    |
| **80–89%**    | Strong                         |
| **70–79%**    | Competent                      |
| **60–69%**    | Needs improvement              |
| **Below 60%** | Does not yet meet expectations |

# 11. Live Technical Review

- The learner must explain the architecture and trace one important user journey from browser to database and back.
- The evaluator may ask the learner to change a requirement, add a test, debug a defect, or explain a query/API decision.
- The learner must distinguish completed features from mocks, stubs, and known limitations.
- The learner may use AI coding assistants if cohort policy permits, but remains responsible for correctness, security, licensing, and explaining every submitted component.
- Do not submit secrets, real patient records, real financial credentials, or personal data. Use synthetic data and sandbox services.

# 12. Learner Completion Checklist

- ☐ I have completed all 15 assessments and can demonstrate each one.
- ☐ My repository contains meaningful commits and no secrets.
- ☐ My application can be installed and run using the documented steps.
- ☐ My automated tests pass and cover important success and failure cases.
- ☐ My API documentation and architecture diagrams match the implementation.
- ☐ My deployed application uses HTTPS and does not expose the database publicly.
- ☐ I have documented limitations, assumptions, and third-party services that are mocked.
- ☐ I am prepared to explain and modify my implementation during a live review.

# 13. Assumptions and Responsible Use

This is an educational engineering assessment, not a certification of legal, financial, medical, or regulatory compliance. Use synthetic data and sandbox integrations. Do not process real payments, medical records, payroll, insurance claims, or identity documents. Any real-world deployment requires domain-specific security, privacy, legal, and compliance review.

A learner may choose an equivalent technology or hosting provider only with evaluator approval and a written explanation showing that all learning outcomes and acceptance criteria remain satisfied.