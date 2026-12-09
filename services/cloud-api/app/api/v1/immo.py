"""Immobilizer job API: enrol, authorise, start, fetch token, complete, abort."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import RequirePrincipal
from app.observability.metrics import inc
from app.services.immo import (
    AUTHORISED_BY,
    OWNER_DECLARATION_TEXT,
    OWNER_DECLARATION_VERSION,
    OWNERSHIP_PROOFS,
    ImmoDenied,
    OwnerDeclaration,
    complete_or_abort,
    create_authorisation,
    eligibility,
    enrol_technician,
    fetch_token,
    get_session,
    is_accredited,
    require_feature,
    require_workshop_and_tech,
    start_session,
)
from app.services.immo_catalog import (
    ALLOW_LIST,
    IMMO_LEASE_DEFAULT_TTL_S,
    IMMO_LEASE_MAX_TTL_S,
    IMMO_MIN_BATTERY_V,
)

router = APIRouter(prefix="/api/v1/immo", tags=["immo"])


def _raise(exc: ImmoDenied) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


class EnrolRequest(BaseModel):
    aasra_member_id: str = Field(min_length=1, max_length=64)
    legal_name: str | None = Field(default=None, max_length=120)
    relationship: str | None = Field(default=None, max_length=20)
    aasra_vsp_expires_on: date | None = None
    national_police_check_dated: date | None = None
    repairer_licence_renewed_at: date | None = None
    declared: bool = False
    privacy_consent: bool = False
    # Ignored identity fields: accepted so old clients do not 422, never trusted.
    tenant_id: str | None = None
    user_id: str | None = None
    aasra_verified: bool | None = None


class AuthorisationRequest(BaseModel):
    """The technician's declaration that the vehicle's owner authorised this work.

    CCA s 57DB(3)(a): a repairer declares it is authorised by the owner, with the
    VIN, before security information is supplied. RootCause records the same
    declaration before it lets the technician start a key-programming session.
    """

    vin: str
    owner_name: str = Field(default="", max_length=120)
    owner_contact: str | None = Field(default=None, max_length=120)
    authorised_by: str = Field(default="", max_length=20)
    ownership_proof: str = Field(default="", max_length=40)
    ownership_proof_note: str | None = Field(default=None, max_length=200)
    photo_id_sighted: bool = False
    declared: bool = False
    # Ignored: never trusted from the client.
    tenant_id: str | None = None


class StartJobRequest(BaseModel):
    vin: str
    authorisation_id: UUID
    oem: str
    operation: str
    device_id: str
    device_tier: str = "dongle"
    ttl_s: int = Field(default=IMMO_LEASE_DEFAULT_TTL_S, ge=1, le=IMMO_LEASE_MAX_TTL_S)
    # Ignored: never trusted from the client.
    aasra_verified: bool | None = None
    tenant_id: str | None = None
    user_id: str | None = None


@router.get("/eligibility")
def get_eligibility(principal: RequirePrincipal) -> dict:
    """Which key-programming gates pass for this user (works when the flag is off)."""
    return eligibility(principal)


@router.get("/profiles")
def profiles(principal: RequirePrincipal) -> dict:
    """Allow-listed procedures this deployment can run, for the guided flow."""
    try:
        require_feature()
    except ImmoDenied as exc:
        _raise(exc)
        raise
    return {
        "min_battery_v": IMMO_MIN_BATTERY_V,
        "default_ttl_s": IMMO_LEASE_DEFAULT_TTL_S,
        "profiles": [
            {
                "oem": p.oem,
                "operation": p.operation,
                "device_tier": p.device_tier,
                "ecu_tx": p.ecu_tx,
                "ecu_rx": p.ecu_rx,
                "profile_id": p.profile_id,
            }
            for p in ALLOW_LIST
        ],
    }


@router.post("/technicians/enrol")
def enrol(req: EnrolRequest, principal: RequirePrincipal) -> dict:
    try:
        cred = enrol_technician(
            principal,
            aasra_member_id=req.aasra_member_id,
            legal_name=req.legal_name,
            relationship=req.relationship,
            aasra_vsp_expires_on=req.aasra_vsp_expires_on,
            national_police_check_dated=req.national_police_check_dated,
            repairer_licence_renewed_at=req.repairer_licence_renewed_at,
            declared=req.declared,
            privacy_consent=req.privacy_consent,
        )
    except ImmoDenied as exc:
        _raise(exc)
        raise
    inc("immo_technician_enrolled")
    return {
        "user_id": str(principal.user_id),
        "aasra_member_id": cred.aasra_member_id,
        "vsp_status": cred.vsp_status,
        "accredited": is_accredited(cred),
    }


@router.get("/technicians/me")
def me(principal: RequirePrincipal) -> dict:
    try:
        require_feature()
        cred = require_workshop_and_tech(principal)
    except ImmoDenied as exc:
        _raise(exc)
        raise
    return {
        "user_id": str(principal.user_id),
        "aasra_member_id": cred.aasra_member_id,
        "vsp_status": cred.vsp_status,
        "accredited": True,
    }


@router.post("/owner-authorisations")
def owner_authorise(req: AuthorisationRequest, principal: RequirePrincipal) -> dict:
    try:
        row = create_authorisation(
            principal,
            req.vin,
            OwnerDeclaration(
                owner_name=req.owner_name,
                owner_contact=req.owner_contact,
                authorised_by=req.authorised_by,
                ownership_proof=req.ownership_proof,
                ownership_proof_note=req.ownership_proof_note,
                photo_id_sighted=req.photo_id_sighted,
                declared=req.declared,
            ),
        )
    except ImmoDenied as exc:
        _raise(exc)
        raise
    inc("immo_owner_authorisation_recorded")
    return {
        "id": str(row.id),
        "expires_at": int(row.expires_at.timestamp()) if row.expires_at else None,
        "declaration_version": row.declaration_version,
    }


@router.get("/owner-declaration")
def owner_declaration(principal: RequirePrincipal) -> dict:
    """The declaration text the technician agrees to, and the accepted proofs."""
    del principal
    return {
        "version": OWNER_DECLARATION_VERSION,
        "text": OWNER_DECLARATION_TEXT,
        "ownership_proofs": OWNERSHIP_PROOFS,
        "authorised_by": AUTHORISED_BY,
    }


@router.post("/sessions")
def start_job(req: StartJobRequest, principal: RequirePrincipal) -> dict:
    try:
        result = start_session(
            principal,
            vin=req.vin,
            authorisation_id=req.authorisation_id,
            oem=req.oem,
            operation=req.operation,
            device_id=req.device_id,
            device_tier=req.device_tier,
            ttl_s=req.ttl_s,
        )
    except ImmoDenied as exc:
        record = getattr(exc, "detail", "")
        if "already active" in record:
            inc("immo_session_conflict")
        _raise(exc)
        raise
    inc("immo_session_started")
    return result


@router.post("/sessions/{session_id}/token")
def get_token(session_id: UUID, principal: RequirePrincipal) -> dict:
    try:
        result = fetch_token(principal, session_id)
    except ImmoDenied as exc:
        _raise(exc)
        raise
    inc("immo_token_fetched")
    return result


@router.post("/sessions/{session_id}/complete")
def complete(session_id: UUID, principal: RequirePrincipal) -> dict:
    try:
        result = complete_or_abort(principal, session_id, abort=False)
    except ImmoDenied as exc:
        _raise(exc)
        raise
    inc("immo_session_completed")
    return result


class AbortRequest(BaseModel):
    # Why it stopped (shown to the technician; kept on the immobilizer audit).
    reason: str = Field(default="", max_length=200)


@router.post("/sessions/{session_id}/abort")
def abort(session_id: UUID, principal: RequirePrincipal, body: AbortRequest | None = None) -> dict:
    try:
        result = complete_or_abort(
            principal, session_id, abort=True, reason=body.reason if body else ""
        )
    except ImmoDenied as exc:
        _raise(exc)
        raise
    inc("immo_session_aborted")
    return result


@router.get("/sessions/{session_id}")
def read_session(session_id: UUID, principal: RequirePrincipal) -> dict:
    try:
        return get_session(principal, session_id)
    except ImmoDenied as exc:
        _raise(exc)
        raise
