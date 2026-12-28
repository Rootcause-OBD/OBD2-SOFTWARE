"""Retention for accreditation and key-programming records (docs/compliance/aasra.md),
and for live readings.

Three rules, run daily (``python -m app.cli compliance-daily``):

- Accreditation evidence files (AASRA account screenshots, licences) are
  deleted ``ACCREDITATION_EVIDENCE_RETENTION_DAYS`` (default 90) after their
  request stops being current: rejected, superseded, expired or revoked. The
  request, the decision and each file's name, size and SHA-256 stay, so the
  record of what was checked survives without keeping the personal documents
  (Privacy Act APP 11.2: destroy what is no longer needed).
- Key-programming records are kept ``COMPLIANCE_RECORD_RETENTION_YEARS``
  (default 5, matching the record a data provider keeps under CCA s 57DE) and
  then deleted: immo audit rows past ``retain_until``, finished immo sessions,
  owner declarations past ``retain_until``, and finished accreditation requests
  (with their events and evidence rows) whose last event is that old.
- Live readings are kept for the plan's ``tier_retention`` days. The same step
  creates the coming months' partitions (migration 018).

Runs on the owner connection because it spans every workshop.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db.models import AccreditationEvent, AccreditationEvidence, AccreditationRequest
from app.db.session import owner_engine
from app.observability.metrics import inc
from app.services import object_store

log = logging.getLogger("obd2.retention")

FINAL = ("REJECTED", "SUPERSEDED", "EXPIRED", "REVOKED")
BATCH = 500


def _now() -> datetime:
    return datetime.now(UTC)


def _last_event():
    """When each request last changed (every status change writes an event)."""
    return (
        select(
            AccreditationEvent.request_id.label("request_id"),
            func.max(AccreditationEvent.at).label("last_at"),
        )
        .group_by(AccreditationEvent.request_id)
        .subquery()
    )


def purge_evidence(now: datetime | None = None) -> dict:
    now = now or _now()
    days = max(int(get_settings().accreditation_evidence_retention_days), 0)
    cutoff = now - timedelta(days=days)
    last = _last_event()
    purged = failed = 0
    with Session(owner_engine()) as session, session.begin():
        rows = session.execute(
            select(AccreditationEvidence, AccreditationRequest)
            .join(AccreditationRequest, AccreditationRequest.id == AccreditationEvidence.request_id)
            .join(last, last.c.request_id == AccreditationRequest.id)
            .where(
                AccreditationEvidence.purged_at.is_(None),
                AccreditationRequest.status.in_(FINAL),
                last.c.last_at < cutoff,
            )
            .limit(BATCH)
            .with_for_update(of=AccreditationEvidence, skip_locked=True)
        ).all()
        for ev, req in rows:
            try:
                object_store.delete(ev.s3_key)
            except object_store.StorageError:
                failed += 1  # Try again tomorrow; the row stays unpurged.
                continue
            ev.purged_at = now
            session.add(
                AccreditationEvent(
                    request_id=req.id,
                    tenant_id=req.tenant_id,
                    at=now,
                    actor_user_id=None,
                    event="evidence_purged",
                    detail={"evidence_id": str(ev.id), "sha256": ev.sha256, "days": days},
                )
            )
            purged += 1
    inc("accreditation_evidence_purged", purged)
    return {"evidence_purged": purged, "evidence_failed": failed}


def purge_records(now: datetime | None = None) -> dict:
    now = now or _now()
    years = max(int(get_settings().compliance_record_retention_years), 1)
    cutoff = now - timedelta(days=365 * years)
    out: dict[str, int] = {}
    with Session(owner_engine()) as session, session.begin():
        out["immo_audit_deleted"] = session.execute(
            text("DELETE FROM immo_audit WHERE retain_until < :now"), {"now": now}
        ).rowcount
        out["immo_sessions_deleted"] = session.execute(
            text(
                "DELETE FROM immo_sessions WHERE status IN ('completed', 'aborted', 'refused') "
                "AND coalesce(completed_at, updated_at, created_at) < :cutoff"
            ),
            {"cutoff": cutoff},
        ).rowcount
        out["owner_authorisations_deleted"] = session.execute(
            text(
                "DELETE FROM owner_authorisations o WHERE o.retain_until < :now "
                "AND NOT EXISTS (SELECT 1 FROM immo_sessions s "
                "WHERE s.tenant_id = o.tenant_id AND s.authorisation_id = o.id)"
            ),
            {"now": now},
        ).rowcount
        last = _last_event()
        old = session.scalars(
            select(AccreditationRequest.id)
            .join(last, last.c.request_id == AccreditationRequest.id)
            .where(AccreditationRequest.status.in_(FINAL), last.c.last_at < cutoff)
            .limit(BATCH)
        ).all()
        removed = 0
        for request_id in old:
            files = session.scalars(
                select(AccreditationEvidence).where(
                    AccreditationEvidence.request_id == request_id,
                    AccreditationEvidence.purged_at.is_(None),
                )
            ).all()
            try:
                for ev in files:
                    object_store.delete(ev.s3_key)
            except object_store.StorageError:
                continue
            session.execute(
                delete(AccreditationRequest).where(AccreditationRequest.id == request_id)
            )
            removed += 1
        out["accreditation_requests_deleted"] = removed
    for key, value in out.items():
        inc(f"retention_{key}", value)
    return out


def maintain_telemetry() -> dict:
    """Create the coming months' partitions, then apply each plan's retention."""
    with owner_engine().begin() as conn:
        created = conn.execute(text("SELECT ensure_telemetry_partitions()")).scalar_one()
    with owner_engine().begin() as conn:
        dropped, deleted = conn.execute(text("SELECT * FROM prune_telemetry_by_tier()")).one()
    inc("retention_telemetry_rows_deleted", deleted)
    return {
        "telemetry_partitions_created": created,
        "telemetry_partitions_dropped": dropped,
        "telemetry_rows_deleted": deleted,
    }


def run(now: datetime | None = None) -> dict:
    now = now or _now()
    result = purge_evidence(now)
    result.update(purge_records(now))
    result.update(maintain_telemetry())
    log.info("retention run: %s", result)
    return result
