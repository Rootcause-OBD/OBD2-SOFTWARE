"""Australian MVIS / AASRA & SGW secure diagnostic gateway compliance hooks (Task 2.3)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field

from app.api.deps import RequirePrincipal
from app.db.models import TechnicianCredential
from app.db.session import tenant_session
from app.observability.metrics import inc
from app.services.aasra import default_verifier
from app.services.immo import is_accredited

router = APIRouter(prefix="/api/v1/gateways", tags=["gateways"])


class AasraCheckRequest(BaseModel):
    workshop_abn: str = ""
    aasra_member_id: str = ""
    oem: str = ""
    # Ignored: never trusted from the client.
    vsp_authorized: bool = False
    tenant_id: str | None = None
    user_id: str | None = None


class SgwUnlockRequest(BaseModel):
    oem: str
    vin: str = Field(default="", max_length=32)
    aasra_member_id: str = ""
    autoauth_account: str = ""
    tenant_id: str | None = None
    user_id: str | None = None


@router.post("/aasra/verify")
def verify_aasra_entitlement(req: AasraCheckRequest, principal: RequirePrincipal) -> dict:
    verified = default_verifier().is_verified(
        principal.tenant_id, tenant_flag=principal.aasra_verified
    )
    well_formed = len(req.workshop_abn.replace(" ", "")) == 11 and bool(req.aasra_member_id.strip())
    # AASRA accredits individuals: eligibility needs the workshop check AND this
    # technician's own reviewed accreditation, never the client's flags or ABN.
    with tenant_session(principal.tenant_id) as session:
        cred = session.get(TechnicianCredential, (principal.tenant_id, principal.user_id))
        if cred is not None:
            session.expunge(cred)
    technician = is_accredited(cred)
    eligible = bool(verified) and technician
    resp: dict = {
        "eligible": eligible,
        "workshop_verified": bool(verified),
        "technician_accredited": technician,
        "scheme": "AU-MVIS-AASRA",
        "oem": req.oem,
        "region": "ap-southeast-2",
        "request_well_formed": well_formed,
    }
    if eligible:
        inc("gateway_aasra_verified")
    return resp


@router.post("/sgw/unlock")
def unlock_sgw_gateway(req: SgwUnlockRequest, principal: RequirePrincipal) -> dict:
    verified = default_verifier().is_verified(
        principal.tenant_id, tenant_flag=principal.aasra_verified
    )
    if not verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SGW unlock requires a verified AASRA workshop on this tenant",
        )
    # No OEM secure-gateway service (e.g. FCA AutoAuth) is integrated, so nothing is
    # unlocked. This used to answer "unlocked" with an ordinary edge lease, which
    # read as if the vehicle's gateway had been opened. Say what is true instead.
    inc("gateway_sgw_not_available")
    # Do not echo the VIN (or even the last four) back to the client.
    return {
        "status": "not_available",
        "oem": req.oem,
        "detail": (
            "Secure-gateway unlock isn't available yet: no OEM gateway service is "
            "connected. Use the OEM's own tool for this vehicle."
        ),
    }
