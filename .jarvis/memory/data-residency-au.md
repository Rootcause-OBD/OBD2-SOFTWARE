---
titulo: Australian data residency and workshop compliance
tags: [australia, residency, aasra, compliance, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Product target: Australian workshops. Keep `AWS_REGION=ap-southeast-2` and `DATA_RESIDENCY_ENFORCE=true` in `.env.example` / production. AASRA accreditation and immobiliser gateway hooks live in cloud-api Task 2.3 path. Do not move PII/VIN-bearing traces to non-AU regions. Edge keeps a local SQLite WAL ring buffer before sync.

Related: [[cloud-api-rls-billing]] · [[arquitectura-rootcause]]
