"""Quota months: AI diagnoses and schematic pages share one watermark and roll together."""

from __future__ import annotations

import os
import uuid
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

os.environ.setdefault("AWS_REGION", "ap-southeast-2")
os.environ.setdefault("CLOUD_SIGNING_PRIVATE_KEY_HEX", "cd" * 32)

from app.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402
from app.services.billing import (  # noqa: E402
    charge_ai_quota,
    charge_schematic_pages,
    current_quota_period,
    usage_this_period,
)

PASSWORD = "correct horse battery"


@pytest.fixture
def client():
    try:
        engine = create_engine(get_settings().database_url)
        with engine.connect() as c:
            c.execute(text("SELECT ai_quota_period_start FROM tenants LIMIT 0"))
        engine.dispose()
    except Exception:  # noqa: BLE001
        pytest.skip("needs Postgres")
    return TestClient(app)


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _workshop(client: TestClient) -> dict:
    res = client.post(
        "/api/v1/auth/signup",
        json={"email": f"quota-{uuid.uuid4().hex[:10]}@example.com", "password": PASSWORD},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    g = client.post(
        "/api/v1/auth/dev-grant-plan", json={"tier": "PRO"}, headers=_auth(body["access_token"])
    )
    assert g.status_code == 200, g.text
    return body


def _last_month() -> date:
    first = current_quota_period()
    return date(first.year - 1, 12, 1) if first.month == 1 else first.replace(month=first.month - 1)


def _set_usage(tenant_id: uuid.UUID, ai: int, pages: int, start: date) -> None:
    engine = create_engine(get_settings().migration_database_url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE tenants SET ai_diagnoses_used = :ai, schematic_pages_used = :pages,"
                " ai_quota_period_start = :start WHERE id = :id"
            ),
            {"ai": ai, "pages": pages, "start": start, "id": tenant_id},
        )
    engine.dispose()


def test_ai_charge_in_a_new_month_also_rolls_schematic_pages(client):
    o = _workshop(client)
    tid = uuid.UUID(o["tenant_id"])
    # Last month: 24 of Pro's 25 pages and 90 AI diagnoses used.
    _set_usage(tid, 90, 24, _last_month())

    ok, used, _ = charge_ai_quota(tid)
    assert ok and used == 1

    # The first charge of the month was an AI diagnosis; pages must have rolled
    # with it, or last month's 24 would block uploads all of this month.
    ok, pages, limit = charge_schematic_pages(tid, 5)
    assert ok, f"pages carried over from last month: {pages}/{limit}"
    assert pages == 5


def test_usage_from_an_earlier_month_reads_as_zero(client):
    o = _workshop(client)
    tid = uuid.UUID(o["tenant_id"])
    _set_usage(tid, 77, 12, _last_month())

    me = client.get("/api/v1/auth/me", headers=_auth(o["access_token"])).json()
    assert me["usage"]["ai_diagnoses_used"] == 0
    assert me["usage"]["schematic_pages_used"] == 0
    billing = client.get("/api/v1/billing", headers=_auth(o["access_token"])).json()
    assert billing["ai_diagnoses_used"] == 0
    assert billing["schematic_pages_used"] == 0

    _set_usage(tid, 7, 3, current_quota_period())
    me = client.get("/api/v1/auth/me", headers=_auth(o["access_token"])).json()
    assert (me["usage"]["ai_diagnoses_used"], me["usage"]["schematic_pages_used"]) == (7, 3)
    billing = client.get("/api/v1/billing", headers=_auth(o["access_token"])).json()
    assert (billing["ai_diagnoses_used"], billing["schematic_pages_used"]) == (7, 3)


def test_usage_this_period_helper():
    class T:
        ai_diagnoses_used = 9
        schematic_pages_used = 4
        ai_quota_period_start = None

    assert usage_this_period(T()) == (0, 0)
    T.ai_quota_period_start = current_quota_period()
    assert usage_this_period(T()) == (9, 4)
