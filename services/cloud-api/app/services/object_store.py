"""Tenant file storage on S3 (SeaweedFS locally, S3 in ap-southeast-2 in AWS).

Every key starts with the kind and the tenant id, so one workshop's files can
never be addressed through another's rows. Objects are private; the API
streams them to signed-in members only.
"""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any
from uuid import UUID

from app.config import get_settings

log = logging.getLogger("obd2.object_store")


class StorageError(RuntimeError):
    """Object storage couldn't be reached or refused the request."""


def _failed(op: str, key: str, exc: Exception) -> StorageError:
    # Callers answer 503 without the cause, so log it here: the kind and error,
    # never the tenant id or object id from the key.
    log.warning(
        "object storage %s failed (%s): %s",
        op,
        key.split("/", 1)[0],
        f"{type(exc).__name__}: {exc}"[:500],
    )
    return StorageError(str(exc))


@lru_cache(maxsize=2)
def _client(fast: bool = False) -> Any:
    """The S3 client. ``fast`` is for calls made while a request waits (sync
    uploads): one attempt and short timeouts, so a hanging S3 costs a request
    about two seconds, not a minute; the outbox drain retries later."""
    import boto3
    from botocore.config import Config

    s = get_settings()
    kwargs: dict[str, Any] = {
        "region_name": s.aws_region,
        "config": Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            retries={"max_attempts": 1 if fast else 2, "mode": "standard"},
            connect_timeout=1 if fast else 3,
            read_timeout=2 if fast else 20,
        ),
    }
    if s.s3_endpoint_url:
        kwargs["endpoint_url"] = s.s3_endpoint_url
    if s.s3_access_key_id and s.s3_secret_access_key:
        kwargs["aws_access_key_id"] = s.s3_access_key_id
        kwargs["aws_secret_access_key"] = s.s3_secret_access_key
    return boto3.client("s3", **kwargs)


def object_key(kind: str, tenant_id: UUID, object_id: UUID, ext: str) -> str:
    if kind not in {"schematics", "dbc", "accreditation", "can_traces"}:
        raise ValueError(f"unknown object kind {kind!r}")
    return f"{kind}/{tenant_id}/{object_id}.{ext.lstrip('.')}"


def key_belongs_to(key: str, tenant_id: UUID) -> bool:
    parts = key.split("/")
    return len(parts) == 3 and parts[1] == str(tenant_id)


_SSE = {"AES256", "aws:kms"}


def put(key: str, data: bytes, content_type: str, *, fast: bool = False) -> None:
    s = get_settings()
    extra: dict[str, str] = {}
    sse = (s.s3_server_side_encryption or "").strip()
    if sse:
        if sse not in _SSE:
            raise StorageError(f"S3_SERVER_SIDE_ENCRYPTION must be one of {sorted(_SSE)}")
        extra["ServerSideEncryption"] = sse
    try:
        _client(fast).put_object(
            Bucket=s.s3_bucket, Key=key, Body=data, ContentType=content_type, **extra
        )
    except Exception as exc:  # botocore raises many types; callers need one
        raise _failed("put", key, exc) from exc


def get(key: str) -> bytes:
    try:
        obj = _client().get_object(Bucket=get_settings().s3_bucket, Key=key)
        return obj["Body"].read()
    except Exception as exc:
        raise _failed("get", key, exc) from exc


def delete(key: str) -> None:
    try:
        _client().delete_object(Bucket=get_settings().s3_bucket, Key=key)
    except Exception as exc:
        raise _failed("delete", key, exc) from exc
