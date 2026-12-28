# Architecture

Status: as built on `main`, 2026-12-11. Build progress and open gates are in [`status.md`](status.md). Dashed parts are designed but not connected.

## System

```
 Workshop PC                                          Cloud (target: AWS ap-southeast-2)
 ┌──────────────────────────────────────────┐        ┌──────────────────────────────────────┐
 │ Browser: Next.js app                     │ HTTPS  │ cloud-api (FastAPI)                  │
 │   edge-client ─ws://127.0.0.1:8765─┐     │───────▶│  auth: sessions, OIDC, logout/revoke │
 └────────────────────────────────────┼─────┘ bearer │  leases + pairing (Ed25519, pinned)  │
 ┌────────────────────────────────────▼─────┐        │  sessions/sync ─▶ Postgres           │
 │ edge-daemon (Rust service)               │        │                └▶ S3 (CAN traces)    │
 │  ws server · pairing · lease verifier    │        │  diagnose: rules + pgvector cases    │
 │  SafetyInterlock ◀─ safety_policy.json   │        │            + LLM (fallback to rules) │
 │  DiagTransport: ISO-TP │ K-line │ ELM    │        │  billing (Stripe) · AASRA · immo     │
 │  HAL: SLCAN STN FTDI SocketCAN J2534 ─┐  │        │  schematics: stored in S3 only       │
 │  j2534-bridge (32-bit process) ◀──────┘  │        └──────────────────────────────────────┘
 │  SQLite ring buffer + audit log (JSONL)  │          ┆ not connected (ADR-B, status.md):
 │  opt-in LAN TLS listener :8766 ──────────┼──┐       ┆ ai-worker (Celery) schematic → graph,
 └──────────────┬───────────────────────────┘  │       ┆ Neo4j topology in diagnosis
                │ OBD-II / K-line / CAN        │
              Vehicle                          │ pinned TLS (QR pairing)
                                               │
 Android app (Expo, apps/mobile) ──────────────┘ relay: vehicle changes go through the PC's interlock
   └─ Bluetooth ELM327: read-only, allow-list send guard (JS + native), no gated services
```

The browser's sync batches (telemetry and the gated-action audit) go to `sessions/sync`. The daemon itself doesn't send CAN frames to the cloud yet.

## Safety token lifecycle

```
 NONE ──SafetyConfirmRequest (preconditions OK, lease OK)──▶ ISSUED(60 s, bound)
 ISSUED ──DiagCommandRequest w/ matching binding──▶ CONSUMED (single use; spent after bind match)
 ISSUED ──expiry / disconnect / mode→SILENT──▶ REVOKED
 ISSUED ──binding mismatch──▶ refused TOKEN_INVALID; token stays ISSUED until expiry
 ISSUED ──expired token presented──▶ refused TOKEN_INVALID; token removed
 CONSUMED ──any reuse──▶ refused TOKEN_INVALID      [impossible: CONSUMED→ISSUED]
```

## Deployment target

Production runs in AWS ap-southeast-2. The cloud API refuses to start in any other region while `DATA_RESIDENCY_ENFORCE=true` (`services/cloud-api/app/config.py`). Nothing deploys there yet: there are no container images or infrastructure-as-code for `cloud-api`, `ai-worker` or `web` (architecture audit finding 4).

## ADR-001: Production data platform

**Status:** Accepted, 2026-12-28. **Decider:** Jack.

**Context.** Production is planned for AWS ap-southeast-2, but Amazon RDS doesn't offer TimescaleDB, which held the live readings. The API has no time-series queries, and there was no production data to migrate. TimescaleDB also couldn't compress a table with row-level security, so readings were isolated by a view instead.

**Decision.** One plain Postgres database on Amazon RDS (with pgvector), plus S3. Live readings are an ordinary table partitioned by month, under the same row-level security as every other tenant table (migration 018). Neo4j, Redis and the schematic worker stay out of the launch.

**Rejected.** Managed TimescaleDB (Tiger Cloud): a second supplier holding customer data. Self-hosted TimescaleDB on EC2: backups, patching and failover become ours.

**Consequences.**

- No compression, so readings take more disk. Revisit if recording becomes automatic or stored readings pass about 500 GB.
- `python -m app.cli compliance-daily` must be scheduled. It creates coming partitions and applies retention, which TimescaleDB used to do by itself. If it stops, inserts still work (the default partition takes them) but nothing is deleted.
- The RDS master user has neither superuser nor BYPASSRLS. A table with forced row-level security therefore needs an `owner_all` policy, or the owner connection sees no rows; `tests/test_rls.py` checks this.
- Root cause from uploaded wiring diagrams is not a launch feature.

## Decisions made in Task 0.1

| Decision | Why |
| --- | --- |
| SeaweedFS replaces MinIO as the local S3 stand-in | MinIO stopped publishing community images in October 2025 and removed `minio/minio` from Docker Hub. Code uses a generic `S3_ENDPOINT_URL`, so this is local-only and swappable. |
| System font stack in the web app | `next/font/google` needs network access at build time; DESIGN.md (A-DES-5) chooses type before Task 4.1. |
| JSON Schema in `packages/schemas` is the source of truth for wire types | Eng review decision d3; codegen arrives in Task 0.2. |
