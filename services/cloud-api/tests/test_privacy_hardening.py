"""Security and privacy fixes from the 2026-12-28 web and API check."""

from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient

from app.services import llm
from app.services.anonymizer import anonymize_case, scrub_text
from tests.test_files import PNG
from tests.test_roles import _auth, _signup, _workshop, client, outbox  # noqa: F401

VIN = "WVWZZZ1JZ3W386752"


# --- scrubbing ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "secret"),
    [
        (f"car {VIN} stalls", VIN),
        (f"car {VIN.lower()} stalls", VIN.lower()),
        ("call 0412 345 678 after", "345"),
        ("call +61 412 345 678 after", "345"),
        ("call +61412345678 after", "345"),
        ("call +61 (0)412 345 678 after", "345"),
        ("call +610412345678 after", "345"),
        ("call 0412.345.678 after", "345"),
        ("call +61.412.345.678 after", "345"),
        ("call (08) 8123 4567 after", "8123"),
        ("mail Dave.Smith@example.com.au after", "Smith"),
    ],
)
def test_scrub_removes_every_common_spelling(raw: str, secret: str):
    out = scrub_text(raw)
    assert secret not in out and "REDACTED" in out
    assert out.startswith(raw.split()[0]) and out.endswith(raw.split()[-1])


@pytest.mark.parametrize(
    "ordinary",
    [
        "P0171 at 2500 rpm, 13.8 V, 0.45 V on O2",
        "JUMPSTARTBATTERYS replaced",  # 17 VIN letters, but a VIN has digits
        "part 06A906033BM, torque 25 Nm",
        "odometer 123456 km",
    ],
)
def test_scrub_leaves_ordinary_notes_alone(ordinary: str):
    assert scrub_text(ordinary) == ordinary


def test_shared_case_scrubs_every_free_text_field():
    out = anonymize_case(
        {
            "wmi_vds": VIN,
            "engine_family": "Dave's Golf 0412 345 678",
            "dtcs": ["P0171", f"for {VIN}"],
            "symptom_summary": "lean",
            "verified_fix": "hose",
        }
    )
    assert VIN not in str(out)
    assert "345" not in out["engine_family"]
    assert out["wmi_vds"] == VIN[:9]


def test_job_text_never_stores_a_vin_or_contact_details(client: TestClient):  # noqa: F811
    tok = _signup(client)["access_token"]
    note = f"{VIN} loses power, ring 0412 345 678"
    body = {"complaint": note, "vehicle_label": f"Golf {VIN}"}
    job = client.post("/api/v1/jobs", json=body, headers=_auth(tok)).json()
    patched = client.patch(f"/api/v1/jobs/{job['id']}", json=body, headers=_auth(tok)).json()
    for j in (job, patched):
        assert VIN not in str(j) and "345 678" not in str(j)
        assert "loses power" in j["complaint"]


def test_case_without_a_vin_can_be_published(client: TestClient):  # noqa: F811
    tok = _signup(client)["access_token"]
    job = client.post("/api/v1/jobs", json={}, headers=_auth(tok)).json()
    url = f"/api/v1/jobs/{job['id']}"
    client.patch(url, json={"dtcs": [{"code": "P0171"}]}, headers=_auth(tok))
    res = client.post(
        f"{url}/close",
        json={"summary": "lean bank 1", "actual_fix": "new hose", "publish_case": True},
        headers=_auth(tok),
    )
    assert res.status_code == 200, res.text
    assert res.json()["closeout"]["case_id"]


def test_copilot_question_reaches_the_model_without_identifiers(client: TestClient):  # noqa: F811
    seen: list[str] = []

    class Model:
        name = label = "test"

        def complete_json(self, *, system: str, prompt: str) -> dict:
            seen.append(prompt)
            return {"answer": "check the hose"}

    tok = _signup(client)["access_token"]
    llm.set_provider_for_tests(Model())
    try:
        res = client.post(
            "/api/v1/diagnose/x/ask",
            json={
                "question": f"why does {VIN} stall? owner 0412 345 678",
                "dtcs": ["P0171", f"for {VIN}"],
            },
            headers=_auth(tok),
        )
    finally:
        llm.set_provider_for_tests(None, active=False)
    assert res.status_code == 200, res.text
    assert "stall" in seen[0] and VIN not in seen[0] and "345 678" not in seen[0]


# --- who may change a job --------------------------------------------------------------


def test_tech_cannot_replace_the_diagnosis_on_someone_elses_job(
    client: TestClient,  # noqa: F811
    outbox,  # noqa: F811
):
    team = _workshop(client, outbox)
    owner, lead, tech = (team[k]["access_token"] for k in ("owner", "lead", "tech"))
    job = client.post("/api/v1/jobs", json={}, headers=_auth(owner)).json()
    url, body = f"/api/v1/diagnose/{job['id']}", {"dtcs": ["P0171"]}

    refused = client.post(url, json=body, headers=_auth(tech))
    assert refused.status_code == 403, refused.text
    seen = client.get(f"/api/v1/jobs/{job['id']}", headers=_auth(tech)).json()
    assert seen["diagnosis"] is None

    assert client.post(url, json=body, headers=_auth(lead)).status_code == 200
    assert client.post(url, json=body, headers=_auth(owner)).status_code == 200
    own = client.post("/api/v1/jobs", json={}, headers=_auth(tech)).json()
    mine = client.post(f"/api/v1/diagnose/{own['id']}", json=body, headers=_auth(tech))
    assert mine.status_code == 200


# --- requests, logs and downloads --------------------------------------------------------


def test_oversized_bodies_are_refused_before_sign_in(client: TestClient):  # noqa: F811
    big = b'{"email":"' + b"a" * (2 * 1024 * 1024) + b'"}'
    json_type = {"Content-Type": "application/json", "Origin": "http://localhost:3000"}
    declared = client.post("/api/v1/auth/login", content=big, headers=json_type)
    assert declared.status_code == 413
    # Refused inside CORS, so the browser can read why.
    assert declared.headers["access-control-allow-origin"] == "http://localhost:3000"
    chunked = client.post(
        "/api/v1/auth/login",
        content=(big[i : i + 65536] for i in range(0, len(big), 65536)),
        headers=json_type,
    )
    assert chunked.status_code == 413


def test_access_log_drops_query_strings():
    record = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        "",
        0,
        '%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1:1", "GET", "/api/v1/team/invites/lookup?token=secret-token", "1.1", 200),
        None,
    )
    log = logging.getLogger("uvicorn.access")
    assert log.filter(record)
    assert "secret-token" not in record.getMessage()
    assert "/api/v1/team/invites/lookup" in record.getMessage()


def test_file_with_a_non_latin_title_downloads(client: TestClient):  # noqa: F811
    tok = _signup(client)["access_token"]
    client.post("/api/v1/auth/dev-grant-plan", json={"tier": "PRO"}, headers=_auth(tok))
    up = client.post(
        "/api/v1/schematics",
        files={"file": ("a.png", PNG, "image/png")},
        data={"title": "配線図 1"},
        headers=_auth(tok),
    )
    assert up.status_code == 201, up.text
    got = client.get(f"/api/v1/schematics/{up.json()['schematic']['id']}/file", headers=_auth(tok))
    assert got.status_code == 200
