"""AASRA / MVIS compliance gates (docs/compliance/aasra.md).

Accreditation is bound to the individual technician; owner authorisation is a
recorded declaration; leases carry what the daemon enforces and never outlive
the accreditation; lapses and revocations stop running sessions; records and
evidence follow the retention rules.
"""

from __future__ import annotations

import base64
import json
import os
import uuid
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

os.environ.setdefault("AWS_REGION", "ap-southeast-2")
os.environ.setdefault("CLOUD_SIGNING_PRIVATE_KEY_HEX", "cd" * 32)

from app.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402
from app.services import accreditation, retention  # noqa: E402
from app.services import email as email_service  # noqa: E402
from app.services.immo_catalog import (  # noqa: E402
    SANDBOX_DEVICE_ID,
    SANDBOX_DEVICE_TIER,
    SANDBOX_ECU_RX,
    SANDBOX_ECU_TX,
    SANDBOX_OEM,
    SANDBOX_OPERATION,
    SANDBOX_VIN,
)

PASSWORD = "correct horse battery"
PDF = b"%PDF-1.4\n% evidence\n"


@pytest.fixture
def client(monkeypatch):
    try:
        engine = create_engine(get_settings().database_url)
        with engine.connect() as c:
            c.execute(text("SELECT ownership_proof FROM owner_authorisations LIMIT 0"))
        engine.dispose()
    except Exception:  # noqa: BLE001
        pytest.skip("needs Postgres migrated to 016")
    monkeypatch.setenv("AASRA_DEV_AUTO_APPROVE", "false")
    rec = _Recorder()
    email_service.set_provider_for_tests(rec)
    yield TestClient(app)
    email_service.set_provider_for_tests(None)


class _Recorder:
    name = "recorder"

    def __init__(self) -> None:
        self.sent: list = []

    def send(self, message, *, sender, reply_to):
        self.sent.append(message)
        return "id"


@contextmanager
def immo_on():
    old = os.environ.get("IMMO_FEATURE_ENABLED")
    os.environ["IMMO_FEATURE_ENABLED"] = "true"
    try:
        yield
    finally:
        if old is None:
            os.environ.pop("IMMO_FEATURE_ENABLED", None)
        else:
            os.environ["IMMO_FEATURE_ENABLED"] = old


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _sql(stmt: str, **params):
    eng = create_engine(get_settings().migration_database_url)
    with eng.begin() as c:
        rows = c.execute(text(stmt), params)
        out = rows.fetchall() if rows.returns_rows else rows.rowcount
    eng.dispose()
    return out


def _signup(client: TestClient, tag: str = "u") -> dict:
    email = f"{tag}-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post("/api/v1/auth/signup", json={"email": email, "password": PASSWORD})
    assert res.status_code == 201, res.text
    return {**res.json(), "email": email}


def _admin(client: TestClient) -> dict:
    admin = _signup(client, "admin")
    assert accreditation.set_platform_admin(admin["email"], True)
    return {"Authorization": f"Bearer {admin['access_token']}"}


def _tech_form(**over) -> dict:
    form = {
        "aasra_member_id": f"aasra {uuid.uuid4().hex[:8]}",
        "legal_name": "Jill  Lee",
        "relationship": "employee",
        "aasra_vsp_expires_on": (date.today() + timedelta(days=200)).isoformat(),
        "national_police_check_dated": (date.today() - timedelta(days=30)).isoformat(),
        "declared": "true",
        "privacy_consent": "true",
    }
    for k, v in over.items():
        if v is None:
            form.pop(k, None)
        else:
            form[k] = v
    return form


def _submit(client: TestClient, token: str, **over):
    return client.post(
        "/api/v1/accreditation/technician",
        data=_tech_form(**over),
        files=[("evidence", ("aasra-account.pdf", PDF, "application/pdf"))],
        headers=_auth(token),
    )


def _ready_technician(client: TestClient, admin: dict, **over) -> tuple[dict, str]:
    """A workshop owner with the IMMO plan, verified business, approved accreditation."""
    tech = _signup(client, "tech")
    tok = tech["access_token"]
    res = client.post(
        "/api/v1/auth/dev-grant-plan",
        headers=_auth(tok),
        json={"tier": "WORKSHOP", "immo_entitled": True},
    )
    assert res.status_code == 200, res.text
    assert client.post("/api/v1/auth/dev-mark-aasra", headers=_auth(tok)).status_code == 200
    sub = _submit(client, tok, **over)
    assert sub.status_code == 201, sub.text
    rid = sub.json()["technician"]["pending"]["id"]
    ok = client.post(f"/api/v1/admin/accreditations/{rid}/approve", json={}, headers=admin)
    assert ok.status_code == 200, ok.text
    return tech, rid


def _declaration(**over) -> dict:
    body = {
        "vin": SANDBOX_VIN,
        "owner_name": "Alex Smith",
        "owner_contact": "alex@example.com",
        "authorised_by": "OWNER",
        "ownership_proof": "REGISTRATION_CERTIFICATE",
        "photo_id_sighted": True,
        "declared": True,
    }
    body.update(over)
    return body


def _start(client: TestClient, token: str, authorisation_id: str):
    return client.post(
        "/api/v1/immo/sessions",
        headers=_auth(token),
        json={
            "vin": SANDBOX_VIN,
            "authorisation_id": authorisation_id,
            "oem": SANDBOX_OEM,
            "operation": SANDBOX_OPERATION,
            "device_id": SANDBOX_DEVICE_ID,
            "device_tier": SANDBOX_DEVICE_TIER,
        },
    )


def _claims(token: str) -> dict:
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


def _audit_events(tenant_id: str) -> list[tuple[str, str]]:
    rows = _sql(
        "SELECT event, detail FROM immo_audit WHERE tenant_id = :t ORDER BY id", t=tenant_id
    )
    return [(r[0], r[1]) for r in rows]


# --- the individual's accreditation -------------------------------------------------


def test_technician_must_identify_themselves_and_consent(client):
    tok = _signup(client, "tech")["access_token"]
    for field, needle in (
        ("legal_name", "full name"),
        ("relationship", "employee, contractor or owner"),
        ("aasra_vsp_expires_on", "VSP"),
        ("privacy_consent", "handles these details"),
    ):
        res = _submit(client, tok, **{field: None})
        assert res.status_code == 422, (field, res.text)
        assert needle in res.json()["detail"], (field, res.json())
    lapsed = _submit(client, tok, aasra_vsp_expires_on=date.today().isoformat())
    assert lapsed.status_code == 422 and "expired" in lapsed.json()["detail"]
    bad_id = _submit(client, tok, aasra_member_id="#1")
    assert bad_id.status_code == 422

    ok = _submit(client, tok, aasra_member_id="  vsp 00 123  ")
    assert ok.status_code == 201, ok.text
    pending = ok.json()["technician"]["pending"]
    assert pending["aasra_member_id"] == "VSP00123"
    assert pending["legal_name"] == "Jill Lee"
    assert pending["relationship"] == "EMPLOYEE"
    assert pending["privacy_consent_at"]
    assert ok.json()["relationships"]["CONTRACTOR"]


def test_approval_cannot_outlast_the_vsp_membership(client):
    admin = _admin(client)
    tok = _signup(client, "tech")["access_token"]
    vsp = date.today() + timedelta(days=40)
    rid = _submit(client, tok, aasra_vsp_expires_on=vsp.isoformat()).json()["technician"][
        "pending"
    ]["id"]
    late = (vsp + timedelta(days=1)).isoformat()
    res = client.post(
        f"/api/v1/admin/accreditations/{rid}/approve", json={"expires_on": late}, headers=admin
    )
    assert res.status_code == 422 and "runs out on" in res.json()["detail"]
    default = client.post(f"/api/v1/admin/accreditations/{rid}/approve", json={}, headers=admin)
    assert default.status_code == 200, default.text
    assert default.json()["expires_at"][:10] <= vsp.isoformat()


def test_one_member_id_belongs_to_one_person(client):
    admin = _admin(client)
    member = f"VSP-{uuid.uuid4().hex[:8]}"
    first = _signup(client, "first")
    second = _signup(client, "second")
    r1 = _submit(client, first["access_token"], aasra_member_id=member).json()["technician"][
        "pending"
    ]["id"]
    r2 = _submit(client, second["access_token"], aasra_member_id=member.lower()).json()[
        "technician"
    ]["pending"]["id"]
    queue = client.get("/api/v1/admin/accreditations", headers=admin).json()["items"]
    item = next(i for i in queue if i["id"] == r2)
    assert [c["subject_email"] for c in item["member_id_conflicts"]] == [first["email"]]
    assert (
        client.post(
            f"/api/v1/admin/accreditations/{r1}/approve", json={}, headers=admin
        ).status_code
        == 200
    )
    clash = client.post(f"/api/v1/admin/accreditations/{r2}/approve", json={}, headers=admin)
    assert clash.status_code == 409 and "one individual" in clash.json()["detail"]
    # The database enforces it too, whatever path writes the row.
    with pytest.raises(Exception, match="ex_accreditation_member_one_person"):
        _sql("UPDATE accreditation_requests SET status = 'APPROVED' WHERE id = :i", i=r2)


def test_old_requests_without_the_individuals_details_are_not_approved(client):
    admin = _admin(client)
    tok = _signup(client, "tech")["access_token"]
    rid = _submit(client, tok).json()["technician"]["pending"]["id"]
    _sql("UPDATE accreditation_requests SET legal_name = NULL WHERE id = :i", i=rid)
    res = client.post(f"/api/v1/admin/accreditations/{rid}/approve", json={}, headers=admin)
    assert res.status_code == 409 and "submit again" in res.json()["detail"]


def test_gateway_check_needs_the_technician_not_just_the_workshop(client):
    tech = _signup(client, "tech")
    tok = tech["access_token"]
    assert client.post("/api/v1/auth/dev-mark-aasra", headers=_auth(tok)).status_code == 200
    body = client.post(
        "/api/v1/gateways/aasra/verify",
        json={"workshop_abn": "51 824 753 556", "aasra_member_id": "X", "vsp_authorized": True},
        headers=_auth(tok),
    ).json()
    assert body["workshop_verified"] is True
    assert body["technician_accredited"] is False and body["eligible"] is False


# --- owner authorisation and the lease ----------------------------------------------


def test_owner_declaration_is_required_and_recorded(client):
    admin = _admin(client)
    tech, rid = _ready_technician(client, admin)
    tok = tech["access_token"]
    with immo_on():
        decl = client.get("/api/v1/immo/owner-declaration", headers=_auth(tok)).json()
        assert decl["version"] and "authorised the workshop" in decl["text"]
        for over, needle in (
            ({"owner_name": ""}, "name of the owner"),
            ({"authorised_by": "NEIGHBOUR"}, "owner or their agent"),
            ({"ownership_proof": "TRUST_ME"}, "proof of ownership"),
            ({"ownership_proof": "OTHER"}, "Describe"),
            ({"photo_id_sighted": False}, "photo ID"),
            ({"declared": False}, "declaration"),
        ):
            res = client.post(
                "/api/v1/immo/owner-authorisations",
                headers=_auth(tok),
                json=_declaration(**over),
            )
            assert res.status_code == 400, (over, res.text)
            assert needle in res.json()["detail"], (over, res.json())
        ok = client.post(
            "/api/v1/immo/owner-authorisations",
            headers=_auth(tok),
            json=_declaration(
                authorised_by="authorised_agent",
                ownership_proof="other",
                ownership_proof_note="Company letter on letterhead\x07",
            ),
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["declaration_version"] == decl["version"]
    row = _sql(
        "SELECT owner_name, authorised_by, ownership_proof, ownership_proof_note, "
        "photo_id_sighted, declaration_text, accreditation_request_id::text, "
        "retain_until > now() + interval '4 years' FROM owner_authorisations WHERE id = :i",
        i=ok.json()["id"],
    )[0]
    assert row[:5] == (
        "Alex Smith",
        "AUTHORISED_AGENT",
        "OTHER",
        "Company letter on letterhead",
        True,
    )
    assert row[5] == decl["text"] and row[6] == rid and row[7] is True
    events = _audit_events(tech["tenant_id"])
    assert "owner_authorised" in [e for e, _ in events]
    assert all("Alex" not in d for _, d in events)  # the owner's name stays out of the audit


def test_lease_carries_the_checked_claims_and_ends_with_the_accreditation(client):
    admin = _admin(client)
    tech, rid = _ready_technician(client, admin)
    tok = tech["access_token"]
    with immo_on():
        aid = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        # The accreditation ends in 10 minutes: the lease may not run past it.
        _sql(
            "UPDATE technician_credentials SET accredited_until = now() + interval '10 minutes' "
            "WHERE user_id = :u",
            u=tech["user_id"],
        )
        res = _start(client, tok, aid)
        assert res.status_code == 200, res.text
        lease = res.json()["lease"]
        claims = _claims(lease["token"])
        assert claims["owner_authorisation_id"] == aid
        assert (claims["ecu_tx"], claims["ecu_rx"]) == (SANDBOX_ECU_TX, SANDBOX_ECU_RX)
        assert claims["accreditation_id"] == rid
        assert claims["aasra_verified"] is True and claims["features"] == ["IMMO_PROGRAM"]
        assert claims["exp"] - claims["iat"] <= 10 * 60
        assert lease["owner_authorisation_id"] == aid


def test_lease_refused_when_accreditation_is_about_to_end(client):
    admin = _admin(client)
    tech, _ = _ready_technician(client, admin)
    tok = tech["access_token"]
    with immo_on():
        aid = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        _sql(
            "UPDATE technician_credentials SET accredited_until = now() + interval '20 seconds' "
            "WHERE user_id = :u",
            u=tech["user_id"],
        )
        res = _start(client, tok, aid)
    assert res.status_code == 403 and "ends too soon" in res.json()["detail"]
    assert any(e == "refused" and "ends too soon" in d for e, d in _audit_events(tech["tenant_id"]))


def test_authorisation_belongs_to_the_technician_who_recorded_it(client):
    admin = _admin(client)
    tech, _ = _ready_technician(client, admin)
    tok = tech["access_token"]
    other = _signup(client, "other")
    with immo_on():
        aid = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        _sql(
            "UPDATE owner_authorisations SET user_id = :u WHERE id = :i",
            u=other["user_id"],
            i=aid,
        )
        res = _start(client, tok, aid)
        assert res.status_code == 403 and "your own" in res.json()["detail"]
        # An authorisation recorded before the declaration existed doesn't count.
        aid2 = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        _sql("UPDATE owner_authorisations SET declaration_version = NULL WHERE id = :i", i=aid2)
        res = _start(client, tok, aid2)
        assert res.status_code == 403 and "full declaration" in res.json()["detail"]


def test_revoking_the_accreditation_stops_a_running_session(client):
    admin = _admin(client)
    tech, rid = _ready_technician(client, admin)
    tok = tech["access_token"]
    with immo_on():
        aid = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        sid = _start(client, tok, aid).json()["session_id"]
        res = client.post(
            f"/api/v1/admin/accreditations/{rid}/revoke",
            json={"reason": "AASRA confirmed the VSP membership was cancelled"},
            headers=admin,
        )
        assert res.status_code == 200
        state = _sql("SELECT status FROM immo_sessions WHERE id = :i", i=sid)[0][0]
        assert state == "aborted"
        assert ("suspended", "technician accreditation revoked") in _audit_events(tech["tenant_id"])
        # And nothing new can start.
        again = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        )
        assert again.status_code == 403


def test_lapse_stops_a_running_session(client):
    admin = _admin(client)
    tech, rid = _ready_technician(client, admin)
    tok = tech["access_token"]
    with immo_on():
        aid = client.post(
            "/api/v1/immo/owner-authorisations", headers=_auth(tok), json=_declaration()
        ).json()["id"]
        sid = _start(client, tok, aid).json()["session_id"]
    _sql(
        "UPDATE accreditation_requests SET expires_at = now() - interval '1 minute' WHERE id = :i",
        i=rid,
    )
    assert accreditation.run_reminders()["expired"] >= 1
    assert _sql("SELECT status FROM immo_sessions WHERE id = :i", i=sid)[0][0] == "aborted"
    assert ("suspended", "technician accreditation expired") in _audit_events(tech["tenant_id"])


def test_leaving_the_workshop_ends_the_accreditation_there(client):
    owner = _signup(client, "owner")
    leaver = _signup(client, "leaver")
    tenant = owner["tenant_id"]
    request_id = uuid.uuid4()
    _sql(
        "INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (:t, :u, 'TECH')",
        t=tenant,
        u=leaver["user_id"],
    )
    _sql(
        "INSERT INTO accreditation_requests (id, tenant_id, kind, user_id, aasra_member_id, "
        "national_police_check_dated, declaration_at, status, expires_at, legal_name, "
        "relationship, aasra_vsp_expires_on, privacy_consent_at) VALUES (:id, :t, "
        "'TECHNICIAN', :u, :m, current_date, now(), 'APPROVED', now() + interval '30 days', "
        "'Lee Ver', 'CONTRACTOR', current_date + 60, now())",
        id=request_id,
        t=tenant,
        u=leaver["user_id"],
        m=f"VSP-{uuid.uuid4().hex[:8]}".upper(),
    )
    _sql(
        "INSERT INTO technician_credentials (tenant_id, user_id, aasra_member_id, vsp_status, "
        "national_police_check_dated, declaration_at, accredited_until, legal_name, "
        "relationship, aasra_vsp_expires_on, approved_request_id) VALUES (:t, :u, 'X', "
        "'active', current_date, now(), now() + interval '30 days', 'Lee Ver', 'CONTRACTOR', "
        "current_date + 60, :id)",
        t=tenant,
        u=leaver["user_id"],
        id=request_id,
    )
    res = client.delete(
        f"/api/v1/team/members/{leaver['user_id']}", headers=_auth(owner["access_token"])
    )
    assert res.status_code == 204, res.text
    status = _sql("SELECT status FROM accreditation_requests WHERE id = :i", i=request_id)
    cred = _sql(
        "SELECT vsp_status, accredited_until FROM technician_credentials "
        "WHERE tenant_id = :t AND user_id = :u",
        t=tenant,
        u=leaver["user_id"],
    )
    assert status[0][0] == "REVOKED"
    assert cred[0] == ("revoked", None)
    events = _sql("SELECT event FROM accreditation_events WHERE request_id = :i", i=request_id)
    assert [e[0] for e in events] == ["left_workshop"]


# --- retention ----------------------------------------------------------------------


def test_evidence_files_are_deleted_after_retention_and_the_record_stays(client):
    admin = _admin(client)
    tech = _signup(client, "tech")
    tok = tech["access_token"]
    pending = _submit(client, tok).json()["technician"]["pending"]
    rid, ev = pending["id"], pending["evidence"][0]["id"]
    client.post(
        f"/api/v1/admin/accreditations/{rid}/reject",
        json={"reason": "The screenshot doesn't show the VSP status"},
        headers=admin,
    )
    assert client.get(f"/api/v1/accreditation/evidence/{ev}", headers=_auth(tok)).content == PDF
    # Not yet: the rejection is recent.
    retention.purge_evidence()
    assert _sql("SELECT purged_at FROM accreditation_evidence WHERE id = :i", i=ev)[0][0] is None
    _sql(
        "UPDATE accreditation_events SET at = now() - interval '200 days' WHERE request_id = :i",
        i=rid,
    )
    out = retention.purge_evidence()
    assert out["evidence_purged"] >= 1
    gone = client.get(f"/api/v1/accreditation/evidence/{ev}", headers=_auth(tok))
    assert gone.status_code == 410
    row = _sql("SELECT sha256, purged_at FROM accreditation_evidence WHERE id = :i", i=ev)[0]
    assert row[0] and row[1] is not None
    events = _sql("SELECT event FROM accreditation_events WHERE request_id = :i ORDER BY at", i=rid)
    assert events[-1][0] == "evidence_purged"
    status = client.get("/api/v1/accreditation", headers=_auth(tok)).json()["technician"]
    assert status["latest"]["evidence"][0]["purged"] is True


def test_records_are_deleted_after_five_years(client):
    tech = _signup(client, "tech")
    tenant = tech["tenant_id"]
    old_auth = uuid.uuid4()
    _sql(
        "INSERT INTO owner_authorisations (id, tenant_id, user_id, vin_hmac, retain_until) "
        "VALUES (:i, :t, :u, :h, now() - interval '1 day')",
        i=old_auth,
        t=tenant,
        u=tech["user_id"],
        h="cd" * 32,
    )
    _sql(
        "INSERT INTO immo_audit (tenant_id, event, detail, retain_until) VALUES "
        "(:t, 'issued', 'old', now() - interval '1 day'), "
        "(:t, 'issued', 'current', now() + interval '1 day')",
        t=tenant,
    )
    out = retention.purge_records(datetime.now(UTC))
    assert out["immo_audit_deleted"] >= 1 and out["owner_authorisations_deleted"] >= 1
    assert _sql("SELECT detail FROM immo_audit WHERE tenant_id = :t", t=tenant) == [("current",)]
    assert _sql("SELECT 1 FROM owner_authorisations WHERE id = :i", i=old_auth) == []


def test_admin_can_run_retention(client):
    admin = _admin(client)
    res = client.post("/api/v1/admin/compliance/run-retention", headers=admin)
    assert res.status_code == 200 and "evidence_purged" in res.json()
    assert res.json()["telemetry_partitions_created"] == 0  # the migration made them
    user = _signup(client, "u")
    denied = client.post(
        "/api/v1/admin/compliance/run-retention", headers=_auth(user["access_token"])
    )
    assert denied.status_code == 403


# --- storage encryption -------------------------------------------------------------


def test_object_store_requests_server_side_encryption_when_configured(monkeypatch):
    from app.services import object_store

    calls: list[dict] = []

    class _Fake:
        def put_object(self, **kw):
            calls.append(kw)

    monkeypatch.setattr(object_store, "_client", lambda fast=False: _Fake())
    monkeypatch.setenv("S3_SERVER_SIDE_ENCRYPTION", "AES256")
    get_settings.cache_clear()
    try:
        object_store.put("k", b"x", "application/pdf")
        assert calls[-1]["ServerSideEncryption"] == "AES256"
        monkeypatch.setenv("S3_SERVER_SIDE_ENCRYPTION", "rot13")
        get_settings.cache_clear()
        with pytest.raises(object_store.StorageError):
            object_store.put("k", b"x", "application/pdf")
        monkeypatch.setenv("S3_SERVER_SIDE_ENCRYPTION", "")
        get_settings.cache_clear()
        object_store.put("k", b"x", "application/pdf")
        assert "ServerSideEncryption" not in calls[-1]
    finally:
        monkeypatch.delenv("S3_SERVER_SIDE_ENCRYPTION", raising=False)
        get_settings.cache_clear()
