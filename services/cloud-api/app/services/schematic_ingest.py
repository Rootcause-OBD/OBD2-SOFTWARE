"""Queue schematic PDF/image text for the ai-worker ingest task.

Uploads stay ``UPLOADED`` until this runs. We extract page text in the API
(trusted host), mark ``PROCESSING``, and hand page strings to Celery. Neo4j
upsert of extracted nodes is still deferred (worker sandbox has no graph
egress by default); the worker returns nodes in the Celery result for a
follow-up drain.
"""

from __future__ import annotations

import io
import logging
from uuid import UUID

from app.config import get_settings

log = logging.getLogger(__name__)


def extract_page_texts(data: bytes, content_type: str) -> list[str]:
    """One text blob per page (images → empty string so the raster fallback runs)."""
    if content_type != "application/pdf":
        return [""]
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            return [""]
        pages: list[str] = []
        for page in reader.pages:
            try:
                pages.append((page.extract_text() or "").strip())
            except Exception:  # noqa: BLE001 - one bad page still queues the rest
                pages.append("")
        return pages or [""]
    except (PdfReadError, ValueError, KeyError, TypeError):
        return [""]


def queue_ingest(
    *,
    tenant_id: UUID,
    schematic_id: UUID,
    size_bytes: int,
    pages: list[str],
    request_id: str | None = None,
) -> bool:
    """Enqueue ``ai_worker.ingest_schematic``. Returns False if Redis is down."""
    settings = get_settings()
    try:
        from celery import Celery

        app = Celery("cloud-api-producer", broker=settings.redis_url)
        app.send_task(
            "ai_worker.ingest_schematic",
            kwargs={
                "tenant_id": str(tenant_id),
                "size_bytes": size_bytes,
                "pages": pages,
                "request_id": request_id,
                "schematic_id": str(schematic_id),
            },
        )
        return True
    except Exception as exc:  # noqa: BLE001 - upload must still succeed
        log.warning(
            "schematic ingest not queued: %s",
            exc,
            extra={"tenant_id": str(tenant_id), "schematic_id": str(schematic_id)},
        )
        return False
