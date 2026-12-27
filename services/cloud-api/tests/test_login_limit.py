"""The per-address limit on wrong passwords (app/services/login_limit.py)."""

from __future__ import annotations

import random
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.config import get_settings
from app.db.session import owner_engine
from app.main import app
from app.services import login_limit

PASSWORD = "correct horse battery"


@pytest.mark.parametrize(
    ("host", "network"),
    [
        ("1.2.3.4", "1.2.3.4"),
        ("::ffff:1.2.3.4", "1.2.3.4"),
        ("2600:1f00:1:2:aaaa::1", "2600:1f00:1:2::/64"),
        ("2600:1f00:1:2:bbbb::9", "2600:1f00:1:2::/64"),
        # Proxies, local development and test clients: not a client's address.
        ("10.0.0.7", None),
        ("127.0.0.1", None),
        ("::1", None),
        ("testclient", None),
        (None, None),
    ],
)
def test_client_network(host: str | None, network: str | None):
    assert login_limit.client_network(host) == network


# --- database-backed ----------------------------------------------------------


@pytest.fixture
def address() -> str:
    try:
        with owner_engine().connect() as c:
            c.execute(text("SELECT 1 FROM login_ip_attempts LIMIT 0"))
    except Exception:  # noqa: BLE001 - unreachable, or an older schema
        pytest.skip("needs Postgres migrated to 017")
    return f"11.{random.randrange(256)}.{random.randrange(256)}.{random.randrange(256)}"


@pytest.fixture
def limit(monkeypatch) -> int:
    monkeypatch.setattr(get_settings(), "auth_ip_max_failures", 6)
    return 6


def _login(address: str, email: str, password: str = "wrong-password"):
    return TestClient(app, client=(address, 50000)).post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )


def _nobody() -> str:
    return f"nobody-{uuid.uuid4().hex}@example.com"


def _account() -> str:
    email = f"limit-{uuid.uuid4().hex}@example.com"
    res = TestClient(app).post("/api/v1/auth/signup", json={"email": email, "password": PASSWORD})
    assert res.status_code == 201, res.text
    return email


def test_one_address_is_stopped_across_accounts_and_others_are_not(address: str, limit: int):
    email = _account()
    assert [_login(address, _nobody()).status_code for _ in range(limit)] == [401] * limit
    blocked = _login(address, email, PASSWORD)
    assert blocked.status_code == 429
    assert blocked.headers["retry-after"] == "900"
    assert _login("12.0.0.1", email, PASSWORD).status_code == 200


def test_parallel_attempts_cannot_get_past_the_limit(address: str, limit: int):
    with ThreadPoolExecutor(16) as pool:
        codes = sorted(pool.map(lambda _: _login(address, _nobody()).status_code, range(16)))
    assert codes == [401] * limit + [429] * (16 - limit)


def test_successful_sign_ins_do_not_use_up_the_limit(address: str, limit: int):
    email = _account()
    assert [_login(address, email, PASSWORD).status_code for _ in range(limit + 2)] == [200] * (
        limit + 2
    )


def test_success_does_not_wipe_earlier_failures(address: str, limit: int):
    """Otherwise signing in to one's own account would buy a fresh allowance."""
    email = _account()
    for _ in range(limit - 1):
        _login(address, _nobody())
    assert _login(address, email, PASSWORD).status_code == 200
    assert _login(address, _nobody()).status_code == 401
    assert _login(address, _nobody()).status_code == 429


def test_a_blocked_address_cannot_lock_an_account(address: str, limit: int):
    email = _account()
    for _ in range(limit):
        _login(address, _nobody())
    for _ in range(6):
        assert _login(address, email).status_code == 429
    assert _login("12.0.0.2", email, PASSWORD).status_code == 200


def test_window_ends_and_old_addresses_are_deleted(address: str, limit: int):
    # In the past, so purging can't touch rows other tests are using.
    start = datetime.now(UTC) - timedelta(days=30)
    other = f"{address}-other"
    assert [login_limit.claim(address, now=start) for _ in range(limit + 1)] == [True] * limit + [
        False
    ]
    later = start + login_limit.WINDOW
    assert login_limit.claim(address, now=later - timedelta(seconds=1)) is False
    assert login_limit.claim(address, now=later) is True
    login_limit.claim(other, now=later + login_limit.WINDOW)
    with owner_engine().connect() as c:
        left = c.execute(
            text("SELECT network FROM login_ip_attempts WHERE network IN (:a, :b)"),
            {"a": address, "b": other},
        ).scalars()
        assert list(left) == [other]


def test_zero_turns_the_limit_off(address: str, monkeypatch):
    monkeypatch.setattr(get_settings(), "auth_ip_max_failures", 0)
    assert all(login_limit.claim(address) for _ in range(50))


def test_the_tenant_role_cannot_read_addresses(address: str):
    with owner_engine().connect() as c:
        assert not c.execute(
            text("SELECT has_table_privilege('diag_app', 'login_ip_attempts', 'SELECT')")
        ).scalar_one()
