"""Password sign-in, /auth/me and the diagnostic session (job) workflow."""

from __future__ import annotations

import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

os.environ.setdefault("AWS_REGION", "ap-southeast-2")
os.environ.setdefault("CLOUD_SIGNING_PRIVATE_KEY_HEX", "cd" * 32)
os.environ.setdefault("VIN_HMAC_KEY_REF", "env://VIN_HMAC_KEY")
os.environ.setdefault("VIN_HMAC_KEY", "test-only-vin-hmac-key-0123456789")

from app.main import app  # noqa: E402
from app.services import identity  # noqa: E402
from app.services.identity import (  # noqa: E402
    IdentityError,
    check_password_policy,
    hash_password,
    normalize_email,
    verify_password,
)

PASSWORD = "correct horse battery"


@pytest.fixture
def client():
    return TestClient(app)


def _require_db() -> None:
    from app.config import get_settings

    try:
        engine = create_engine(get_settings().database_url)
        with engine.connect() as c:
            c.execute(text("SELECT password_hash FROM users LIMIT 0"))
        engine.dispose()
    except Exception:  # noqa: BLE001 - OperationalError or a missing 005 column
        pytest.skip("needs Postgres migrated to 005")


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _signup(client: TestClient, **extra) -> tuple[str, dict]:
    email = f"tech-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post(
        "/api/v1/auth/signup",
        json={"email": email, "password": PASSWORD, "workshop_name": "Test Auto", **extra},
    )
    assert res.status_code == 201, res.text
    return email, res.json()


# --- pure helpers -------------------------------------------------------------


def test_password_hash_round_trip_and_rejects_wrong():
    stored = hash_password(PASSWORD)
    assert stored.startswith("scrypt$")
    assert PASSWORD not in stored
    assert verify_password(PASSWORD, stored)
    assert not verify_password("correct horse batterz", stored)
    assert not verify_password(PASSWORD, None)
    assert not verify_password(PASSWORD, "garbage")


def test_password_policy_and_email_normalisation():
    with pytest.raises(IdentityError):
        check_password_policy("short")
    with pytest.raises(IdentityError):
        check_password_policy("aaaaaaaaaaaa")
    check_password_policy(PASSWORD)
    assert normalize_email("  Jack@Example.COM ") == "jack@example.com"
    with pytest.raises(IdentityError):
        normalize_email("not-an-email")


def test_me_and_jobs_need_a_session(client: TestClient):
    for method, path in (
        ("get", "/api/v1/auth/me"),
        ("get", "/api/v1/jobs"),
        ("post", "/api/v1/jobs"),
    ):
        res = getattr(client, method)(path, **({"json": {}} if method == "post" else {}))
        assert res.status_code == 401, (path, res.status_code)


# --- database-backed ----------------------------------------------------------


def test_signup_login_me_and_workspace_list(client: TestClient):
    _require_db()
    email, body = _signup(client, display_name="Jack")
    me = client.get("/api/v1/auth/me", headers=_auth(body["access_token"]))
    assert me.status_code == 200, me.text
    data = me.json()
    assert data["user"]["email"] == email
    assert data["workspace"]["role"] == "OWNER"
    assert data["workspace"]["name"] == "Test Auto"
    assert data["entitlements"]["tier"] == "COMMUNITY"
    assert data["usage"]["ai_diagnoses_used"] == 0
    assert len(data["workspaces"]) == 1
    # Apps name the plan to upgrade to from this list; Mobile isn't sold yet.
    assert data["offered_tiers"] == ["COMMUNITY", "PRO", "WORKSHOP", "FLEET"]

    dup = client.post("/api/v1/auth/signup", json={"email": email, "password": PASSWORD})
    assert dup.status_code == 409

    ok = client.post("/api/v1/auth/login", json={"email": email.upper(), "password": PASSWORD})
    assert ok.status_code == 200, ok.text
    assert ok.json()["tenant_id"] == body["tenant_id"]


def test_login_does_not_reveal_which_part_failed_and_locks_out(client: TestClient):
    _require_db()
    email, _ = _signup(client)
    unknown = client.post(
        "/api/v1/auth/login", json={"email": "nobody-x@example.com", "password": PASSWORD}
    )
    wrong = client.post("/api/v1/auth/login", json={"email": email, "password": "wrong-password"})
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["detail"] == wrong.json()["detail"]
    for _ in range(4):
        client.post("/api/v1/auth/login", json={"email": email, "password": "wrong-password"})
    locked = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert locked.status_code == 423


def test_parallel_guesses_cannot_get_past_the_lockout(client: TestClient, monkeypatch):
    """Every request reads the account before any continues; still only five are checked."""
    _require_db()
    email, _ = _signup(client)
    guesses = 12
    all_read = threading.Barrier(guesses, timeout=30)
    checked: list[str] = []
    real_lookup, real_verify = identity.user_by_email, identity.verify_password

    def lookup(address: str):
        user = real_lookup(address)
        all_read.wait()
        return user

    def verify(password: str, stored: str | None) -> bool:
        checked.append(password)
        return real_verify(password, stored)

    monkeypatch.setattr(identity, "user_by_email", lookup)
    monkeypatch.setattr(identity, "verify_password", verify)

    def guess(n: int) -> int:
        return client.post(
            "/api/v1/auth/login", json={"email": email, "password": f"wrong-password-{n}"}
        ).status_code

    with ThreadPoolExecutor(guesses) as pool:
        statuses = sorted(pool.map(guess, range(guesses)))

    assert len(checked) == identity.MAX_FAILED_LOGINS
    assert statuses == [401] * 5 + [423] * 7

    monkeypatch.undo()
    right = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert right.status_code == 423


def test_right_password_on_the_last_try_clears_the_count(client: TestClient):
    _require_db()
    email, _ = _signup(client)

    def login(password: str) -> int:
        return client.post(
            "/api/v1/auth/login", json={"email": email, "password": password}
        ).status_code

    for _ in range(2):  # the second round only passes if the first left nothing behind
        assert [login("wrong-password") for _ in range(4)] == [401] * 4
        assert login(PASSWORD) == 200


def test_lockout_ends_after_fifteen_minutes(client: TestClient):
    _require_db()
    email, _ = _signup(client)
    start = datetime.now(UTC)

    def status(password: str, now: datetime) -> int:
        try:
            identity.authenticate(email, password, now=now)
        except IdentityError as e:
            return e.status_code
        return 200

    assert [status("wrong-password", start) for _ in range(6)] == [401] * 5 + [423]
    assert status(PASSWORD, start + identity.LOCKOUT - timedelta(seconds=1)) == 423
    later = start + identity.LOCKOUT
    # A fresh allowance, not an immediate re-lock on the first slip.
    assert status("wrong-password", later) == 401
    assert status(PASSWORD, later) == 200


def test_job_lifecycle_and_report(client: TestClient):
    _require_db()
    _, body = _signup(client)
    h = _auth(body["access_token"])
    start = client.post(
        "/api/v1/jobs",
        headers=h,
        json={
            "edge_session_id": f"sess_{uuid.uuid4().hex[:12]}",
            "vin": "6FPAAAJGSW8B12345",
            "vehicle_label": "Ford Falcon BA",
            "adapter_id": "virtual-ford-falcon-ba",
            "lease_tier": "COMMUNITY",
        },
    )
    assert start.status_code == 201, start.text
    job = start.json()
    assert job["status"] == "OPEN"
    assert job["vin_redacted"] == "6FPAAAJGS" + "•" * 8
    assert "6FPAAAJGSW8B12345" not in start.text

    again = client.post("/api/v1/jobs", headers=h, json={"edge_session_id": job["edge_session_id"]})
    assert again.json()["id"] == job["id"], "re-attaching to the same daemon session"

    bad = client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"dtcs": [{"code": "X1"}]})
    assert bad.status_code == 422

    upd = client.patch(
        f"/api/v1/jobs/{job['id']}",
        headers=h,
        json={
            "dtcs": [
                {"code": "p0171", "module": "PCM", "status": "confirmed", "source": "OBD 03"},
                {"code": "P0171", "module": "PCM", "status": "confirmed", "source": "OBD 03"},
                {"code": "C1145", "module": "ABS", "status": "confirmed", "source": "UDS 19"},
            ],
            "alerts": [
                {
                    "rule_id": "audit.consistent",
                    "severity": "INFO",
                    "title": "VIN and odometer agree across 3 modules",
                }
            ],
        },
    )
    assert upd.status_code == 200, upd.text
    assert [d["code"] for d in upd.json()["dtcs"]] == ["P0171", "C1145"]

    listed = client.get("/api/v1/jobs?status=OPEN", headers=h).json()
    assert listed["open"] == 1 and listed["jobs"][0]["id"] == job["id"]

    closed = client.post(
        f"/api/v1/jobs/{job['id']}/close",
        headers=h,
        json={
            "summary": "Lean bank 1 at idle",
            "actual_fix": "Replaced split PCV hose",
            "parts_replaced": ["PCV hose", " "],
            "publish_case": True,
        },
    )
    assert closed.status_code == 200, closed.text
    out = closed.json()
    assert out["status"] == "CLOSED"
    assert out["closeout"]["parts_replaced"] == ["PCV hose"]
    assert out["closeout"]["case_id"]

    again_close = client.post(
        f"/api/v1/jobs/{job['id']}/close",
        headers=h,
        json={"summary": "x" * 5, "actual_fix": "y" * 5},
    )
    assert again_close.status_code == 409
    frozen = client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"complaint": "late"})
    assert frozen.status_code == 409

    report = client.get(f"/api/v1/jobs/{job['id']}/report", headers=h)
    assert report.status_code == 200, report.text
    rep = report.json()
    assert rep["workshop"]["name"] == "Test Auto"
    assert rep["job"]["closeout"]["actual_fix"] == "Replaced split PCV hose"


def test_recorded_live_data_comes_back_in_order_for_replay(client: TestClient):
    _require_db()
    _, a = _signup(client)
    h = _auth(a["access_token"])
    job = client.post("/api/v1/jobs", headers=h, json={}).json()
    empty = client.get(f"/api/v1/jobs/{job['id']}/telemetry", headers=h)
    assert empty.status_code == 200, empty.text
    assert empty.json() == {"pids": [], "samples": [], "truncated": False}

    edge = f"sess_{uuid.uuid4().hex[:12]}"
    client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"edge_session_id": edge})
    rows = [
        {
            "time": "2026-12-14T10:00:01+00:00",
            "pid": 12,
            "name": "Engine RPM",
            "unit": "rpm",
            "value": 900,
        },
        {
            "time": "2026-12-14T10:00:00+00:00",
            "pid": 5,
            "name": "Coolant",
            "unit": "°C",
            "value": 88,
        },
        {
            "time": "2026-12-14T10:00:00+00:00",
            "pid": 12,
            "name": "Engine RPM",
            "unit": "rpm",
            "value": 850,
        },
    ]
    synced = client.post(
        "/api/v1/sessions/sync",
        headers=h,
        json={
            "batch_id": f"b-{uuid.uuid4()}",
            "session_id": edge,
            "watermark_us": 1,
            "telemetry_rows": rows,
        },
    )
    assert synced.status_code == 200, synced.text

    got = client.get(f"/api/v1/jobs/{job['id']}/telemetry", headers=h).json()
    assert got["truncated"] is False
    assert got["pids"] == [
        {"pid": 5, "name": "Coolant", "unit": "°C"},
        {"pid": 12, "name": "Engine RPM", "unit": "rpm"},
    ]
    t0 = 1_797_242_400_000  # 2026-12-14T10:00:00Z
    assert got["samples"] == [[t0, 5, 88.0], [t0, 12, 850.0], [t0 + 1000, 12, 900.0]]

    later = client.get(
        f"/api/v1/jobs/{job['id']}/telemetry",
        headers=h,
        params={"after": "2026-12-14T10:00:00+00:00"},
    ).json()
    assert later["samples"] == [[t0 + 1000, 12, 900.0]]

    _, b = _signup(client)
    other = client.get(f"/api/v1/jobs/{job['id']}/telemetry", headers=_auth(b["access_token"]))
    assert other.status_code == 404


def test_jobs_are_tenant_isolated(client: TestClient):
    _require_db()
    _, a = _signup(client)
    _, b = _signup(client)
    job = client.post("/api/v1/jobs", headers=_auth(a["access_token"]), json={}).json()
    other = client.get(f"/api/v1/jobs/{job['id']}", headers=_auth(b["access_token"]))
    assert other.status_code == 404
    assert client.get("/api/v1/jobs", headers=_auth(b["access_token"])).json()["jobs"] == []


def test_clients_cannot_write_the_diagnosis(client: TestClient):
    """Only POST /diagnose writes job.diagnosis (it feeds the customer report)."""
    _require_db()
    _, a = _signup(client)
    h = _auth(a["access_token"])
    job = client.post("/api/v1/jobs", headers=h, json={}).json()
    forged = {"dtcs": ["P0300"], "result": {"ranked_causes": [{"dtc": "P0300"}]}, "at": "x"}
    res = client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"diagnosis": forged})
    assert res.status_code == 200, res.text
    assert res.json()["diagnosis"] is None
    client.patch(
        f"/api/v1/jobs/{job['id']}",
        headers=h,
        json={"dtcs": [{"code": "P0171", "module": "ENGINE"}]},
    )
    ran = client.post(f"/api/v1/diagnose/{job['id']}", headers=h, json={"dtcs": ["P0171"]})
    assert ran.status_code == 200, ran.text
    stored = client.get(f"/api/v1/jobs/{job['id']}", headers=h).json()["diagnosis"]
    assert stored["dtcs"] == ["P0171"]
    client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"diagnosis": forged})
    assert client.get(f"/api/v1/jobs/{job['id']}", headers=h).json()["diagnosis"] == stored


def test_publish_case_needs_dtcs(client: TestClient):
    _require_db()
    _, body = _signup(client)
    h = _auth(body["access_token"])
    job = client.post("/api/v1/jobs", headers=h, json={}).json()
    res = client.post(
        f"/api/v1/jobs/{job['id']}/close",
        headers=h,
        json={"summary": "No codes", "actual_fix": "Nothing", "publish_case": True},
    )
    assert res.status_code == 422


def test_attach_device_session_once_and_scrub_alert_evidence(client: TestClient):
    _require_db()
    _, body = _signup(client)
    h = _auth(body["access_token"])
    job = client.post("/api/v1/jobs", headers=h, json={"vehicle_label": "Walk-in"}).json()
    assert job["edge_session_id"] is None
    edge = f"sess_{uuid.uuid4().hex[:12]}"
    first = client.patch(f"/api/v1/jobs/{job['id']}", headers=h, json={"edge_session_id": edge})
    assert first.status_code == 200 and first.json()["edge_session_id"] == edge
    # Set once: a later daemon session does not move the job's telemetry.
    second = client.patch(
        f"/api/v1/jobs/{job['id']}", headers=h, json={"edge_session_id": "sess_other_1"}
    )
    assert second.json()["edge_session_id"] == edge
    # Another job cannot claim a device session that is already attached.
    other = client.post("/api/v1/jobs", headers=h, json={}).json()
    clash = client.patch(f"/api/v1/jobs/{other['id']}", headers=h, json={"edge_session_id": edge})
    assert clash.status_code == 409

    vin = "6FPAAAJGSW8B12345"
    upd = client.patch(
        f"/api/v1/jobs/{job['id']}",
        headers=h,
        json={
            "alerts": [
                {
                    "rule_id": "audit.vin_mismatch",
                    "severity": "RED",
                    "title": "VIN differs between modules",
                    "evidence_json": {"PCM": vin, "IC": {"vin": vin}},
                }
            ]
        },
    )
    assert upd.status_code == 200, upd.text
    assert vin not in upd.text
    assert upd.json()["alerts"][0]["evidence_json"]["IC"]["vin"] == "[VIN_REDACTED]"


def test_service_functions_only_offer_procedures_on_file(client: TestClient):
    _require_db()
    _, body = _signup(client)
    h = _auth(body["access_token"])
    assert client.get("/api/v1/service-functions").status_code in (401, 403)

    sim = client.get(
        "/api/v1/service-functions?adapter_id=virtual-ford-falcon-ba", headers=h
    ).json()
    assert sim["source"] == "simulator"
    by_id = {f["id"]: f for f in sim["functions"]}
    assert len(by_id) == 11
    oil = by_id["oil_reset"]
    assert oil["availability"] == "simulated"
    assert oil["procedure"]["start_hex"] == "31010501"
    assert (oil["procedure"]["tx_id"], oil["procedure"]["rx_id"]) == (0x720, 0x728)
    assert oil["checklist"], "every function has a technician checklist"
    assert by_id["abs_bleed"]["procedure"]["stop_hex"] == "1001"
    assert by_id["injector_coding"]["availability"] == "no_verified_procedure"
    # Nothing in any procedure uses SecurityAccess (0x27).
    for f in sim["functions"]:
        proc = f["procedure"] or {}
        for key in ("enter_session_hex", "start_hex", "stop_hex", "exit_session_hex"):
            assert not str(proc.get(key) or "").startswith("27")

    real = client.get("/api/v1/service-functions?adapter_id=serial-ttyUSB0", headers=h).json()
    assert real["source"] == "none"
    assert all(f["procedure"] is None for f in real["functions"])

    assert client.get("/api/v1/vehicles/not_a_profile/services").status_code == 404


def test_dtc_codes_accept_sae_and_raw_manufacturer_hex():
    from app.api.v1.jobs import _DTC

    for ok in ("P0171", "C1145", "U0100", "B1A2F", "2A82", "29E0", "A1B2C3"):
        assert _DTC.match(ok), ok
    for bad in ("P4171", "X0171", "P01", "P0171 ", "ZZZZ", "1234567"):
        assert not _DTC.match(bad), bad


def test_unknown_vehicle_profile_falls_back_to_generic_obd():
    from app.services.vehicle_registry import GENERIC_PROFILE, get_vehicle_platform

    generic = get_vehicle_platform("no_such_profile")
    assert generic["make"].startswith("Universal OBD-II")
    assert get_vehicle_platform(None)["make"] == generic["make"]
    assert get_vehicle_platform(GENERIC_PROFILE)["make"] == generic["make"]


# --- sign-out revokes every session (users.token_version, migration 019) -------


def _require_token_version() -> None:
    from app.config import get_settings

    _require_db()
    engine = create_engine(get_settings().database_url)
    try:
        with engine.connect() as c:
            c.execute(text("SELECT token_version FROM users LIMIT 0"))
    except Exception:  # noqa: BLE001
        pytest.skip("needs Postgres migrated to 019")
    finally:
        engine.dispose()


def test_logout_revokes_every_session_and_sign_in_still_works(client):
    _require_token_version()
    email, first = _signup(client)
    second = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert second.status_code == 200, second.text
    a, b = first["access_token"], second.json()["access_token"]
    assert client.get("/api/v1/auth/me", headers=_auth(a)).status_code == 200

    out = client.post("/api/v1/auth/logout", headers=_auth(a))
    assert out.status_code == 200, out.text
    # Both outstanding tokens are dead, not just the one that signed out.
    for token in (a, b):
        res = client.get("/api/v1/auth/me", headers=_auth(token))
        assert res.status_code == 401, res.text

    again = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert again.status_code == 200, again.text
    fresh = again.json()["access_token"]
    assert client.get("/api/v1/auth/me", headers=_auth(fresh)).status_code == 200


def test_dev_session_after_logout_is_not_born_revoked(client, monkeypatch):
    _require_token_version()
    monkeypatch.setenv("AUTH_ALLOW_DEV_LOGIN", "true")
    email = f"dev-{uuid.uuid4().hex[:10]}@example.com"
    first = client.post("/api/v1/auth/dev-session", json={"email": email})
    if first.status_code == 403:
        pytest.skip("dev login disabled in this configuration")
    assert first.status_code == 200, first.text
    token = first.json()["access_token"]
    assert client.post("/api/v1/auth/logout", headers=_auth(token)).status_code == 200

    fresh = client.post("/api/v1/auth/dev-session", json={"email": email})
    assert fresh.status_code == 200, fresh.text
    res = client.get("/api/v1/auth/me", headers=_auth(fresh.json()["access_token"]))
    assert res.status_code == 200, res.text
