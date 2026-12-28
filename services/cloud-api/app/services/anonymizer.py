"""PII & tenant scrubber for shared resolved_cases corpus (Task 2.2, A-CEO-6)."""

from __future__ import annotations

import re
from typing import Any

# A VIN always has digits, so a 17-letter word is left alone.
_VIN_RE = re.compile(r"\b(?=[A-Z]*[0-9])[A-HJ-NPR-Z0-9]{17}\b", re.IGNORECASE)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# 0412 345 678, 0412.345.678, (08) 8123 4567, +61 412 345 678, +61 (0)412 345 678
_PHONE_RE = re.compile(
    r"(?<![\w+(])(?:\+?61[ .-]?(?:(?:\(0\)|0)[ .-]?)?|\(?0)[2-478]\)?(?:[ .-]?[0-9]){8}\b"
)
_WMI_VDS_RE = re.compile(r"[A-HJ-NPR-Z0-9]{1,9}")


def scrub_text(text: str) -> str:
    cleaned = _VIN_RE.sub("[VIN_REDACTED]", text)
    cleaned = _EMAIL_RE.sub("[EMAIL_REDACTED]", cleaned)
    cleaned = _PHONE_RE.sub("[PHONE_REDACTED]", cleaned)
    return cleaned


def anonymize_case(raw_case: dict[str, Any]) -> dict[str, Any]:
    """Removes tenant/user identifiers and full VINs; keeps WMI+VDS (positions 1-9) only."""
    vin = str(raw_case.get("vin") or "")
    # Cut even when the caller says it is already only the first nine.
    wmi_vds = (vin if len(vin) >= 9 else str(raw_case.get("wmi_vds") or "")).strip().upper()[:9]
    if not _WMI_VDS_RE.fullmatch(wmi_vds):
        wmi_vds = "UNKNOWN"
    return {
        "wmi_vds": wmi_vds,
        "engine_family": scrub_text(str(raw_case.get("engine_family", "unknown"))),
        "dtcs": sorted({scrub_text(str(c)).upper() for c in raw_case.get("dtcs", [])}),
        "symptom_summary": scrub_text(str(raw_case.get("symptom_summary", ""))),
        "verified_fix": scrub_text(str(raw_case.get("verified_fix", ""))),
        "parts_replaced": [scrub_text(str(p)) for p in raw_case.get("parts_replaced", [])],
    }


def stored_wmi_vds(value: str | None) -> str | None:
    """``wmi_vds`` for the database, which takes exactly nine characters or nothing."""
    return value if value and len(value) == 9 and _WMI_VDS_RE.fullmatch(value) else None


def scrub_value(value: Any) -> Any:
    """Recursively scrub strings in a telemetry or audit payload."""
    if isinstance(value, str):
        return scrub_text(value)
    if isinstance(value, dict):
        return {str(k): scrub_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub_value(v) for v in value]
    return value


def anonymize_telemetry_row(row: dict[str, Any]) -> dict[str, Any]:
    cleaned = scrub_value(row)
    if not isinstance(cleaned, dict):
        return {}
    return cleaned


def anonymize_audit_entry(entry: dict[str, Any]) -> dict[str, Any]:
    cleaned = scrub_value(entry)
    if not isinstance(cleaned, dict):
        return {}
    return cleaned
