"""Immobilizer job gates: accreditation, owner authorisation, leases, audit.

The gates (docs/compliance/aasra.md):

1. the feature is on, the workshop has a Workshop or Fleet plan with the IMMO
   add-on, and its business details were verified;
2. the technician personally holds a current, admin-reviewed accreditation:
   approved, not past its end date, not past their AASRA VSP membership expiry,
   police check or licence within 2 years, with their name and relationship to
   the workshop on record (``is_accredited``);
3. before each job, the technician records the owner's authorisation for that
   VIN (``create_authorisation``), mirroring CCA s 57DB(3)(a);
4. the immobilizer lease the daemon needs is issued only after all of that, is
   bound to the VIN, device, module and owner authorisation, and never outlives
   the accreditation or the authorisation (``start_session``).

Every grant and refusal goes to ``immo_audit``, kept five years.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy.exc import IntegrityError

from app.api.deps import Principal
from app.config import get_settings
from app.db.models import (
    ImmoAuditEntry,
    ImmoSession,
    OwnerAuthorisation,
    SubscriptionTier,
    TechnicianCredential,
)
from app.db.session import tenant_session
from app.db.vin import normalize_vin, resolve_secret, vin_hmac
from app.services.aasra import default_verifier
from app.services.flags import immo_feature_enabled
from app.services.immo_catalog import (
    IMMO_LEASE_DEFAULT_TTL_S,
    lookup_profile,
)
from app.services.oem import OemAdapter, OemUnavailable, default_adapter
from app.services.signing import SigningKeyError, issue_immo_lease

STATUTORY_CHECK_YEARS = 2
ADELAIDE = ZoneInfo("Australia/Adelaide")
OWNER_AUTHORISATION_TTL = timedelta(hours=24)
# A lease needs at least this long before the accreditation or the owner
# authorisation runs out, or it isn't issued.
MIN_LEASE_S = 60

OWNERSHIP_PROOFS = {
    "REGISTRATION_CERTIFICATE": "Registration certificate or renewal notice",
    "PURCHASE_DOCUMENT": "Contract of sale or purchase invoice",
    "FINANCE_OR_LEASE_DOCUMENT": "Finance or lease agreement",
    "FLEET_RECORD": "Fleet or company asset register",
    "OTHER": "Other (describe it)",
}
AUTHORISED_BY = {
    "OWNER": "The registered owner",
    "AUTHORISED_AGENT": "Someone the owner authorised (fleet manager, company officer)",
}
OWNER_DECLARATION_VERSION = "2026-12-v1"
OWNER_DECLARATION_TEXT = (
    "I declare that the owner of the vehicle with this VIN, or a person they "
    "authorised, has asked this workshop to program or add keys or immobilizer "
    "components to it and has authorised the workshop to access and use the "
    "vehicle's security information for that work. I have sighted their photo ID "
    "and the proof of ownership recorded here, and I will use this session only "
    "for this vehicle."
)


@dataclass(frozen=True)
class OwnerDeclaration:
    owner_name: str
    owner_contact: str | None
    authorised_by: str
    ownership_proof: str
    ownership_proof_note: str | None
    photo_id_sighted: bool
    declared: bool


class ImmoDenied(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _now() -> datetime:
    return datetime.now(UTC)


def _hmac(vin: str) -> str:
    try:
        key = resolve_secret(get_settings().vin_hmac_key_ref)
        return vin_hmac(vin, key)
    except (RuntimeError, OSError, ValueError) as exc:
        raise ImmoDenied(
            503, "VIN hashing is not configured on this server. Ask an administrator."
        ) from exc


def _today() -> date:
    return datetime.now(ADELAIDE).date()


def paperwork_current(cred: TechnicianCredential, today: date | None = None) -> bool:
    today = today or _today()
    cutoff = date(today.year - STATUTORY_CHECK_YEARS, today.month, today.day)
    police_ok = (
        cred.national_police_check_dated is not None and cred.national_police_check_dated >= cutoff
    )
    licence_ok = (
        cred.repairer_licence_renewed_at is not None and cred.repairer_licence_renewed_at >= cutoff
    )
    return bool(cred.declaration_at) and (police_ok or licence_ok)


def details_complete(cred: TechnicianCredential) -> bool:
    """The individual is identified: name, relationship, VSP expiry, reviewed request."""
    return bool(
        (cred.aasra_member_id or "").strip()
        and (cred.legal_name or "").strip()
        and cred.relationship
        and cred.aasra_vsp_expires_on is not None
        and cred.approved_request_id is not None
    )


def vsp_current(cred: TechnicianCredential, today: date | None = None) -> bool:
    today = today or _today()
    return cred.aasra_vsp_expires_on is not None and cred.aasra_vsp_expires_on >= today


def is_accredited(cred: TechnicianCredential | None, now: datetime | None = None) -> bool:
    if cred is None:
        return False
    now = now or _now()
    if cred.vsp_status != "active" or cred.accredited_until is None:
        return False
    until = cred.accredited_until
    if until.tzinfo is None:
        until = until.replace(tzinfo=UTC)
    return (
        until > now
        and paperwork_current(cred)
        and details_complete(cred)
        and vsp_current(cred, now.astimezone(ADELAIDE).date())
    )


def accreditation_ends_at(cred: TechnicianCredential) -> datetime:
    """When this technician's right to a lease ends: approval end or VSP expiry."""
    assert cred.accredited_until is not None and cred.aasra_vsp_expires_on is not None
    until = cred.accredited_until
    if until.tzinfo is None:
        until = until.replace(tzinfo=UTC)
    vsp_end = datetime.combine(
        cred.aasra_vsp_expires_on + timedelta(days=1), datetime.min.time(), tzinfo=ADELAIDE
    ).astimezone(UTC)
    return min(until, vsp_end)


def record_audit(
    tenant_id: UUID,
    *,
    event: str,
    session_id: UUID | None = None,
    user_id: UUID | None = None,
    aasra_member_id: str | None = None,
    vin_hmac_value: str | None = None,
    device_id: str | None = None,
    device_tier: str | None = None,
    oem: str | None = None,
    operation: str | None = None,
    detail: str = "",
    nrc: int | None = None,
) -> None:
    # Never accept a detail that looks like a hex key or PIN.
    cleaned = (detail or "")[:500]
    if any(token in cleaned.lower() for token in ("payload_hex", "pin=", "key=")):
        cleaned = "redacted"
    now = _now()
    with tenant_session(tenant_id) as session:
        session.add(
            ImmoAuditEntry(
                tenant_id=tenant_id,
                session_id=session_id,
                at=now,
                user_id=user_id,
                aasra_member_id=aasra_member_id,
                vin_hmac=vin_hmac_value,
                device_id=device_id,
                device_tier=device_tier,
                oem=oem,
                operation=operation,
                event=event,
                nrc=nrc,
                detail=cleaned,
                retain_until=now
                + timedelta(days=365 * get_settings().compliance_record_retention_years),
            )
        )


def require_feature() -> None:
    if not immo_feature_enabled():
        raise ImmoDenied(403, "Immobilizer support is not enabled")


def require_workshop_and_tech(principal: Principal) -> TechnicianCredential:
    require_feature()
    if principal.tier not in {SubscriptionTier.WORKSHOP, SubscriptionTier.FLEET}:
        raise ImmoDenied(403, "Immobilizer tools require a Workshop or Fleet plan")
    if not principal.immo_entitled:
        raise ImmoDenied(403, "Immobilizer add-on is not active on this workspace")
    verified = default_verifier().is_verified(
        principal.tenant_id, tenant_flag=principal.aasra_verified
    )
    if not verified:
        raise ImmoDenied(403, "Workshop is not AASRA-verified")
    with tenant_session(principal.tenant_id) as session:
        cred = session.get(TechnicianCredential, (principal.tenant_id, principal.user_id))
        # Detach before the session closes.
        if cred is not None:
            session.expunge(cred)
    if not is_accredited(cred):
        raise ImmoDenied(403, "Technician is not accredited for security information")
    assert cred is not None
    return cred


def eligibility(principal: Principal) -> dict:
    """Each gate for key programming, so the UI can show what is missing.

    Read-only; the gates are still enforced by ``require_workshop_and_tech``.
    """
    enabled = immo_feature_enabled()
    plan_ok = principal.tier in {SubscriptionTier.WORKSHOP, SubscriptionTier.FLEET}
    aasra_ok = bool(
        default_verifier().is_verified(principal.tenant_id, tenant_flag=principal.aasra_verified)
    )
    with tenant_session(principal.tenant_id) as session:
        cred = session.get(TechnicianCredential, (principal.tenant_id, principal.user_id))
        if cred is not None:
            session.expunge(cred)
    if cred is None:
        tech_status = "not_enrolled"
    elif is_accredited(cred):
        tech_status = "accredited"
    elif cred.vsp_status == "active" and not details_complete(cred):
        tech_status = "details_missing"
    elif not paperwork_current(cred) or (
        cred.aasra_vsp_expires_on is not None and not vsp_current(cred)
    ):
        tech_status = "paperwork_expired"
    elif cred.vsp_status == "active":
        tech_status = "expired"
    else:
        tech_status = "pending"
    accredited_until = None
    if cred is not None and cred.accredited_until is not None:
        accredited_until = cred.accredited_until.isoformat()
    checks = {
        "feature_enabled": enabled,
        "plan": plan_ok,
        "addon": bool(principal.immo_entitled),
        "aasra": aasra_ok,
        "technician": tech_status == "accredited",
    }
    return {
        "checks": checks,
        "ready": all(checks.values()),
        "technician": {
            "status": tech_status,
            "aasra_member_id": cred.aasra_member_id if cred else None,
            "legal_name": cred.legal_name if cred else None,
            "accredited_until": accredited_until,
            "aasra_vsp_expires_on": (
                cred.aasra_vsp_expires_on.isoformat()
                if cred is not None and cred.aasra_vsp_expires_on
                else None
            ),
        },
    }


def enrol_technician(
    principal: Principal,
    *,
    aasra_member_id: str,
    national_police_check_dated: date | None,
    repairer_licence_renewed_at: date | None,
    declared: bool,
    legal_name: str | None = None,
    relationship: str | None = None,
    aasra_vsp_expires_on: date | None = None,
    privacy_consent: bool = False,
) -> TechnicianCredential:
    """JSON enrolment without evidence files (older clients).

    Goes through the same reviewed workflow as ``POST /accreditation/technician``,
    so in production it needs evidence and ends up pending admin review; only
    the explicit local dev flag approves on submit.
    """
    from fastapi import HTTPException

    from app.services import accreditation

    require_feature()
    try:
        accreditation.submit(
            principal,
            accreditation.TECHNICIAN,
            aasra_member_id=aasra_member_id,
            declared=declared,
            privacy_consent=privacy_consent,
            files=[],
            legal_name=legal_name,
            relationship=relationship,
            aasra_vsp_expires_on=aasra_vsp_expires_on,
            national_police_check_dated=national_police_check_dated,
            repairer_licence_renewed_at=repairer_licence_renewed_at,
        )
    except HTTPException as exc:
        raise ImmoDenied(
            400 if exc.status_code == 422 else exc.status_code, str(exc.detail)
        ) from exc
    with tenant_session(principal.tenant_id) as session:
        cred = session.get(TechnicianCredential, (principal.tenant_id, principal.user_id))
        assert cred is not None
        session.expunge(cred)
    return cred


def _clean(text: str | None, limit: int) -> str:
    return " ".join("".join(c if c.isprintable() else " " for c in (text or "")).split())[:limit]


def _check_declaration(decl: OwnerDeclaration) -> OwnerDeclaration:
    name = _clean(decl.owner_name, 120)
    if len(name) < 2 or not any(c.isalpha() for c in name):
        raise ImmoDenied(400, "Enter the name of the owner (or the person they authorised)")
    by = (decl.authorised_by or "").strip().upper()
    if by not in AUTHORISED_BY:
        raise ImmoDenied(400, "Say who authorised the work: the owner or their agent")
    proof = (decl.ownership_proof or "").strip().upper()
    if proof not in OWNERSHIP_PROOFS:
        raise ImmoDenied(400, "Choose the proof of ownership you sighted")
    note = _clean(decl.ownership_proof_note, 200) or None
    if proof == "OTHER" and not note:
        raise ImmoDenied(400, "Describe the proof of ownership you sighted")
    if not decl.photo_id_sighted:
        raise ImmoDenied(400, "Sight the owner's photo ID before recording the authorisation")
    if not decl.declared:
        raise ImmoDenied(400, "Tick the owner authorisation declaration")
    return OwnerDeclaration(
        owner_name=name,
        owner_contact=_clean(decl.owner_contact, 120) or None,
        authorised_by=by,
        ownership_proof=proof,
        ownership_proof_note=note,
        photo_id_sighted=True,
        declared=True,
    )


def _refused(principal: Principal, why: str, **fields) -> None:
    """Record a refused key-programming step (no secrets, one line)."""
    try:
        record_audit(
            principal.tenant_id,
            event="refused",
            user_id=principal.user_id,
            detail=_audit_text(why),
            **fields,
        )
    except Exception:  # noqa: BLE001 - the refusal itself must still reach the caller
        pass


def create_authorisation(
    principal: Principal, vin: str, declaration: OwnerDeclaration
) -> OwnerAuthorisation:
    try:
        cred = require_workshop_and_tech(principal)
        decl = _check_declaration(declaration)
        try:
            normalized = normalize_vin(vin)
        except ValueError as exc:
            raise ImmoDenied(400, str(exc)) from exc
    except ImmoDenied as exc:
        if exc.status_code == 403 and immo_feature_enabled():
            _refused(principal, f"owner authorisation refused: {exc.detail}")
        raise
    digest = _hmac(normalized)
    now = _now()
    with tenant_session(principal.tenant_id) as session:
        row = OwnerAuthorisation(
            id=uuid4(),
            tenant_id=principal.tenant_id,
            user_id=principal.user_id,
            vin_hmac=digest,
            declared_at=now,
            expires_at=now + OWNER_AUTHORISATION_TTL,
            owner_name=decl.owner_name,
            owner_contact=decl.owner_contact,
            authorised_by=decl.authorised_by,
            ownership_proof=decl.ownership_proof,
            ownership_proof_note=decl.ownership_proof_note,
            photo_id_sighted=True,
            declaration_version=OWNER_DECLARATION_VERSION,
            declaration_text=OWNER_DECLARATION_TEXT,
            accreditation_request_id=cred.approved_request_id,
            retain_until=now
            + timedelta(days=365 * get_settings().compliance_record_retention_years),
        )
        session.add(row)
        session.flush()
        session.expunge(row)
    record_audit(
        principal.tenant_id,
        event="owner_authorised",
        user_id=principal.user_id,
        aasra_member_id=cred.aasra_member_id,
        vin_hmac_value=digest,
        detail=(
            f"owner authorisation {row.id} recorded ({decl.authorised_by.lower()}, "
            f"{decl.ownership_proof.lower()}, declaration {OWNER_DECLARATION_VERSION})"
        ),
    )
    return row


def start_session(
    principal: Principal,
    *,
    vin: str,
    authorisation_id: UUID,
    oem: str,
    operation: str,
    device_id: str,
    device_tier: str,
    ttl_s: int = IMMO_LEASE_DEFAULT_TTL_S,
) -> dict:
    try:
        return _start_session(
            principal,
            vin=vin,
            authorisation_id=authorisation_id,
            oem=oem,
            operation=operation,
            device_id=device_id,
            device_tier=device_tier,
            ttl_s=ttl_s,
        )
    except ImmoDenied as exc:
        if exc.status_code in {403, 409} and immo_feature_enabled():
            _refused(
                principal,
                f"session refused: {exc.detail}",
                device_id=(device_id or "").strip()[:128] or None,
                oem=oem[:40] if oem else None,
                operation=operation[:60] if operation else None,
            )
        raise


def _start_session(
    principal: Principal,
    *,
    vin: str,
    authorisation_id: UUID,
    oem: str,
    operation: str,
    device_id: str,
    device_tier: str,
    ttl_s: int,
) -> dict:
    cred = require_workshop_and_tech(principal)
    profile = lookup_profile(oem, operation, device_tier)
    if profile is None:
        raise ImmoDenied(403, "Operation is not on the immobilizer allow-list")
    try:
        normalized = normalize_vin(vin)
    except ValueError as exc:
        raise ImmoDenied(400, str(exc)) from exc
    digest = _hmac(normalized)
    device = (device_id or "").strip()
    if not device:
        raise ImmoDenied(400, "device_id is required")
    now = _now()
    with tenant_session(principal.tenant_id) as session:
        auth = session.get(OwnerAuthorisation, authorisation_id)
        if auth is None or auth.tenant_id != principal.tenant_id:
            raise ImmoDenied(403, "Owner authorisation not found")
        if auth.user_id != principal.user_id:
            raise ImmoDenied(403, "Record your own owner authorisation for this job")
        if auth.declaration_version is None:
            raise ImmoDenied(403, "Record the owner authorisation again with the full declaration")
        if auth.vin_hmac != digest:
            raise ImmoDenied(403, "Owner authorisation does not match this VIN")
        auth_ends = auth.expires_at
        if auth_ends is not None:
            auth_ends = auth_ends if auth_ends.tzinfo else auth_ends.replace(tzinfo=UTC)
            if auth_ends <= now:
                raise ImmoDenied(403, "Owner authorisation has expired")
        # The lease never outlives the accreditation or the owner authorisation.
        not_after = accreditation_ends_at(cred)
        if auth_ends is not None:
            not_after = min(not_after, auth_ends)
        if (not_after - now).total_seconds() < MIN_LEASE_S:
            raise ImmoDenied(403, "Your accreditation or the owner authorisation ends too soon")
        job_id = uuid4()
        jti = str(uuid4())
        try:
            lease = issue_immo_lease(
                str(principal.tenant_id),
                str(principal.user_id),
                session_id=str(job_id),
                jti=jti,
                vin=normalized,
                device_id=device,
                device_tier=profile.device_tier,
                oem=profile.oem,
                operation=profile.operation,
                owner_authorisation_id=str(auth.id),
                ecu_tx=profile.ecu_tx,
                ecu_rx=profile.ecu_rx,
                accreditation_id=str(cred.approved_request_id),
                not_after=int(not_after.timestamp()),
                ttl_s=ttl_s,
            )
        except SigningKeyError as exc:
            raise ImmoDenied(503, str(exc)) from exc
        expires = datetime.fromtimestamp(lease["expires_at"], tz=UTC)
        row = ImmoSession(
            id=job_id,
            tenant_id=principal.tenant_id,
            user_id=principal.user_id,
            authorisation_id=auth.id,
            vin_hmac=digest,
            oem=profile.oem,
            operation=profile.operation,
            device_id=device,
            device_tier=profile.device_tier,
            lease_jti=jti,
            expires_at=expires,
            status="active",
        )
        session.add(row)
        try:
            session.flush()
        except IntegrityError as exc:
            raise ImmoDenied(
                409, "An immobilizer session is already active for this VIN or device"
            ) from exc
    record_audit(
        principal.tenant_id,
        event="issued",
        session_id=job_id,
        user_id=principal.user_id,
        aasra_member_id=cred.aasra_member_id,
        vin_hmac_value=digest,
        device_id=device,
        device_tier=profile.device_tier,
        oem=profile.oem,
        operation=profile.operation,
        detail=f"immo_lease issued under owner authorisation {authorisation_id}",
    )
    return {
        "session_id": str(job_id),
        "status": "active",
        "lease": lease,
        "ecu_tx": profile.ecu_tx,
        "ecu_rx": profile.ecu_rx,
        "profile_id": profile.profile_id,
    }


def _load_active(
    principal: Principal, session_id: UUID
) -> tuple[ImmoSession, TechnicianCredential]:
    cred = require_workshop_and_tech(principal)
    with tenant_session(principal.tenant_id) as session:
        row = session.get(ImmoSession, session_id)
        if row is None or row.tenant_id != principal.tenant_id or row.user_id != principal.user_id:
            raise ImmoDenied(404, "Immobilizer session not found")
        session.expunge(row)
    return row, cred


def fetch_token(principal: Principal, session_id: UUID, adapter: OemAdapter | None = None) -> dict:
    row, cred = _load_active(principal, session_id)
    if row.status not in {"pending", "active"}:
        raise ImmoDenied(409, f"Session is {row.status}")
    if row.expires_at.tzinfo is None:
        exp = row.expires_at.replace(tzinfo=UTC)
    else:
        exp = row.expires_at
    if exp <= _now():
        raise ImmoDenied(409, "Session lease has expired")
    adapter = adapter or default_adapter()
    try:
        token = adapter.issue_token(oem=row.oem, operation=row.operation)
    except OemUnavailable as exc:
        record_audit(
            principal.tenant_id,
            event="refused",
            session_id=session_id,
            user_id=principal.user_id,
            aasra_member_id=cred.aasra_member_id,
            vin_hmac_value=row.vin_hmac,
            device_id=row.device_id,
            device_tier=row.device_tier,
            oem=row.oem,
            operation=row.operation,
            detail="oem token unavailable",
        )
        raise ImmoDenied(503, str(exc)) from exc
    with tenant_session(principal.tenant_id) as session:
        live = session.get(ImmoSession, session_id)
        if live is not None:
            live.token_fetched_at = _now()
            live.status = "active"
    record_audit(
        principal.tenant_id,
        event="token_fetched",
        session_id=session_id,
        user_id=principal.user_id,
        aasra_member_id=cred.aasra_member_id,
        vin_hmac_value=row.vin_hmac,
        device_id=row.device_id,
        device_tier=row.device_tier,
        oem=row.oem,
        operation=row.operation,
        detail="oem token issued (secret not stored)",
    )
    return {
        "session_id": str(session_id),
        "oem": token.oem,
        "operation": token.operation,
        "payload_hex": token.payload_hex,
        "description": token.description,
    }


def complete_or_abort(
    principal: Principal, session_id: UUID, *, abort: bool, reason: str = ""
) -> dict:
    row, cred = _load_active(principal, session_id)
    if row.status in {"completed", "aborted"}:
        raise ImmoDenied(409, f"Session is already {row.status}")
    status = "aborted" if abort else "completed"
    event = "aborted" if abort else "completed"
    now = _now()
    with tenant_session(principal.tenant_id) as session:
        live = session.get(ImmoSession, session_id)
        if live is None:
            raise ImmoDenied(404, "Immobilizer session not found")
        if live.status in {"completed", "aborted"}:
            raise ImmoDenied(409, f"Session is already {live.status}")
        live.status = status
        live.completed_at = now
        live.updated_at = now
    record_audit(
        principal.tenant_id,
        event=event,
        session_id=session_id,
        user_id=principal.user_id,
        aasra_member_id=cred.aasra_member_id,
        vin_hmac_value=row.vin_hmac,
        device_id=row.device_id,
        device_tier=row.device_tier,
        oem=row.oem,
        operation=row.operation,
        detail=f"{status}: {_audit_text(reason)}" if reason.strip() else status,
    )
    return {"session_id": str(session_id), "status": status}


def _audit_text(text: str) -> str:
    """One line of plain text for the audit (no control characters), max 200."""
    return " ".join("".join(c if c.isprintable() else " " for c in text).split())[:200]


def get_session(principal: Principal, session_id: UUID) -> dict:
    row, _cred = _load_active(principal, session_id)
    return {
        "session_id": str(row.id),
        "status": row.status,
        "oem": row.oem,
        "operation": row.operation,
        "device_id": row.device_id,
        "device_tier": row.device_tier,
        "expires_at": int(row.expires_at.timestamp()),
        "token_fetched": row.token_fetched_at is not None,
    }
