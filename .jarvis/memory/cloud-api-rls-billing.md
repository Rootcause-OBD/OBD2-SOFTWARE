---
titulo: Cloud API — RLS, sync, Stripe, residency
tags: [cloud-api, rls, stripe, australia, saas, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

- **Region:** production AWS `ap-southeast-2`. With `DATA_RESIDENCY_ENFORCE=true` the API refuses other regions (`services/cloud-api/app/config.py`).
- **Tenancy:** `FORCE ROW LEVEL SECURITY` on tenant tables; app uses non-owner role; `SET LOCAL` per transaction (A-ENG-5).
- **Sync:** idempotent `batch_id` + watermark + transactional outbox (A-CEO-2).
- **Billing:** Stripe Checkout + webhook signature verify + event-ID idempotency (A-CEO-3). FLEET tier, AASRA accreditation workflow.
- **Diagnose:** Neo4j topology via one repository module with tenant filter; pgvector hybrid RAG; LLM failures fall back without charging quota (A-CEO-1).
- Local creds in README / `.env.example` are **dev only**.

Related: [[arquitectura-rootcause]] · [[data-residency-au]]
