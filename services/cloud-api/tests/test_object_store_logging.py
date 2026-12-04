"""A storage failure is answered with a bare 503, so its cause must reach the log."""

from __future__ import annotations

import logging
import uuid

import pytest

from app.services import object_store


def test_put_failure_logs_the_cause_without_tenant_or_object_ids(monkeypatch, caplog):
    class Unreachable:
        def put_object(self, **_kwargs):
            raise ConnectionError("endpoint down")

    monkeypatch.setattr(object_store, "_client", lambda fast=False: Unreachable())
    tenant, obj = uuid.uuid4(), uuid.uuid4()
    key = object_store.object_key("dbc", tenant, obj, "dbc")

    with caplog.at_level(logging.WARNING, logger="obd2.object_store"):
        with pytest.raises(object_store.StorageError):
            object_store.put(key, b"x", "text/plain")

    message = caplog.records[-1].getMessage()
    assert "put failed (dbc)" in message
    assert "ConnectionError: endpoint down" in message
    assert str(tenant) not in message and str(obj) not in message
