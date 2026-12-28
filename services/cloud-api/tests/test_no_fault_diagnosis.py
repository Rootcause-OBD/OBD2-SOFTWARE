"""Regression gate for RC-003a: no fabricated no-code diagnosis or AI charge."""

from types import SimpleNamespace

import pytest

from app.api.v1 import diagnose as api
from app.services import ai_diagnostic_agent as agent
from app.services import embeddings


def forbidden(*args, **kwargs):
    pytest.fail("A no-fault-code request attempted external work or modified a job")


@pytest.mark.parametrize("codes", [[], [""], ["  "], ["p0000"], [" P0000 ", ""]])
def test_rules_do_not_invent_faults(codes, monkeypatch):
    monkeypatch.setattr(embeddings, "embed_canonical_text", forbidden)
    result = agent.diagnose_session(
        "scan",
        codes,
        matched_cases=[{"case_id": "irrelevant"}],
        vehicle_profile="generic_obd2_uds",
    )
    assert result["ranked_causes"] == []
    assert result["matched_cases"] == []
    assert result["quota_charged"] is False
    assert "does not establish" in result["summary"]


@pytest.mark.parametrize("codes", [[], ["p0000"], ["  ", "P0000"]])
def test_no_code_route_skips_model_quota_case_search_and_job_write(codes, monkeypatch):
    for name in (
        "configured_llm",
        "charge_ai_quota",
        "refund_ai_quota",
        "find_similar_cases",
        "_attach_diagnosis",
    ):
        monkeypatch.setattr(api, name, forbidden)
    monkeypatch.setattr(embeddings, "embed_canonical_text", forbidden)
    result = api.run_diagnosis(
        "scan", api.DiagnoseRequest(dtcs=codes), SimpleNamespace(tenant_id="test")
    )
    assert result["ranked_causes"] == []
    assert result["quota_charged"] is False
    assert result["fallback_reason"] == "insufficient_evidence"
    assert result["fallback_text"] == result["summary"]


def test_normalization_preserves_real_and_legacy_codes():
    assert agent.normalize_diagnostic_codes([" p0171 ", "P0171", "42", "P0000", ""]) == [
        "P0171",
        "42",
    ]


def test_real_codes_still_reach_rules(monkeypatch):
    # The rules engine never embeds: case search embeds once, in find_similar_cases.
    monkeypatch.setattr(embeddings, "embed_canonical_text", forbidden)
    result = agent.diagnose_session("scan", ["p0171", "P0000", "P0171"])
    assert [cause["dtc"] for cause in result["ranked_causes"]] == ["P0171"]


def test_reported_embedding_model_is_the_configured_one(monkeypatch):
    monkeypatch.delenv("EMBEDDING_BACKEND_URL", raising=False)
    result = agent.diagnose_session("scan", ["P0171"])
    assert result["embedding_model"] == embeddings.FALLBACK_EMBEDDING_MODEL
    monkeypatch.setenv("EMBEDDING_BACKEND_URL", "https://embed.ap-southeast-2.example")
    monkeypatch.setenv("EMBEDDING_MODEL", "bge-small-en-v1.5-ap-se-2")
    result = agent.diagnose_session("scan", ["P0171"])
    assert result["embedding_model"] == "bge-small-en-v1.5-ap-se-2"


def test_an_unnamed_vehicle_is_never_diagnosed_as_a_named_one():
    generic = agent.get_vehicle_platform("generic_obd2_uds")
    result = agent.diagnose_session("scan", ["P0171"])
    assert result["engine"] == generic["engine"]
    assert result["shared_circuit_nodes"] == generic["shared_nodes"]
    assert result["ranked_causes"][0]["confidence_band"] == "LOW"
    answer = agent.answer_technician_followup("scan", "What next?", dtcs=["P0171"])
    assert answer["vehicle"] == result["vehicle"]
    assert "Ranger" not in answer["answer"]
