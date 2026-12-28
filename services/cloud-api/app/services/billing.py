"""Subscription catalog, quota metering, and Stripe event application."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db.models import StripeEvent, SubscriptionTier, Tenant
from app.db.session import owner_engine, tenant_session
from app.services.immo_availability import (
    IMMO_AVAILABILITY,
    IMMO_SALE_AVAILABLE,
    IMMO_UNAVAILABLE_MESSAGE,
)
from app.services.plans import PlanFileError, load_plans

log = logging.getLogger(__name__)

QUOTA_TZ = ZoneInfo("Australia/Adelaide")
CURRENCY = "AUD"
OVERAGE_AUD = 0.25
TRIAL_DAYS = 14
# Subscription statuses after which a new Checkout is fine; anything else still bills.
# "incomplete" never took a first payment: the customer must be able to try again.
ENDED_SUBSCRIPTION_STATUSES = frozenset({"none", "canceled", "incomplete_expired", "unpaid"})
# Also covers a first payment still open. Stripe lets it be paid for 23 hours, so it
# still blocks a second Checkout, but it has no plan to protect or give grace to.
NOTHING_PAID_STATUSES = ENDED_SUBSCRIPTION_STATUSES | {"incomplete"}
# Statuses that unlock nothing: not paid yet, stopped paying, or ended.
NO_ACCESS_STATUSES = frozenset({"canceled", "unpaid", "incomplete", "incomplete_expired", "paused"})
LIVE_STATUSES = frozenset({"active", "trialing"})


@dataclass(frozen=True)
class TierQuota:
    display_name: str
    monthly_price_aud: int
    annual_price_aud: int
    ai_diagnoses: int
    schematic_pages: int
    seats: int
    sites: int
    features: tuple[str, ...]
    description: str


# Built from packages/schemas/plan_features.json (the one plan table; see app/services/plans.py).
_PLANS = load_plans()
if {t.tier for t in _PLANS.tiers} != {t.value for t in SubscriptionTier}:
    raise PlanFileError("plan_features.json tiers must match the subscription_tier enum")

TIER_QUOTAS: dict[SubscriptionTier, TierQuota] = {
    SubscriptionTier(t.tier): TierQuota(
        display_name=t.display_name,
        monthly_price_aud=t.monthly_price_aud,
        annual_price_aud=t.annual_price_aud,
        ai_diagnoses=t.ai_diagnoses,
        schematic_pages=t.schematic_pages,
        seats=t.seats,
        sites=t.sites,
        features=t.lease_features,
        description=t.description,
    )
    for t in _PLANS.tiers
}
PAID_TIERS = frozenset(SubscriptionTier(t.tier) for t in _PLANS.tiers if t.paid)
IMMO_ELIGIBLE = frozenset(SubscriptionTier(t.tier) for t in _PLANS.tiers if t.immo_eligible)
# Rank used to detect downgrades (and to bump lease_version).
_TIER_RANK = {SubscriptionTier(t.tier): t.rank for t in _PLANS.tiers}

IMMO_ADDON = {
    "monthly_price_aud": 49,
    "annual_price_aud": 490,
    "eligible_tiers": tuple(t.tier for t in _PLANS.tiers if t.immo_eligible),
    "feature": "IMMO_PROGRAM",
    "availability": IMMO_AVAILABILITY,
    "purchase_available": IMMO_SALE_AVAILABLE,
    "description": IMMO_UNAVAILABLE_MESSAGE,
}


class BillingApplyError(Exception):
    """Webhook processing failed; the HTTP layer should not return 2xx."""

    def __init__(self, message: str, status_code: int = 500) -> None:
        super().__init__(message)
        self.status_code = status_code


def today_adelaide() -> date:
    """Quota periods follow the calendar month in Australia/Adelaide."""
    return datetime.now(QUOTA_TZ).date()


def period_start_adelaide(day: date | None = None) -> date:
    d = day or today_adelaide()
    return d.replace(day=1)


def tier_rank(tier: SubscriptionTier) -> int:
    return _TIER_RANK[tier]


def offered_tiers() -> frozenset[SubscriptionTier]:
    """Tiers a workspace can see and buy. MOBILE only once PLAN_MOBILE_ENABLED is on."""
    hidden = set() if get_settings().plan_mobile_enabled else {SubscriptionTier.MOBILE}
    return frozenset(t for t in SubscriptionTier if t not in hidden)


def catalog_public() -> dict[str, Any]:
    settings = get_settings()
    offered = offered_tiers()
    offered_names = {t.value for t in offered}
    tiers = []
    for tier, q in TIER_QUOTAS.items():
        if tier not in offered:
            continue
        tiers.append(
            {
                "tier": tier.value,
                "display_name": q.display_name,
                "monthly_price_aud": q.monthly_price_aud,
                "annual_price_aud": q.annual_price_aud,
                "annual_is_10_for_12": q.monthly_price_aud > 0,
                "ai_diagnoses": q.ai_diagnoses,
                "schematic_pages": q.schematic_pages,
                "seats": q.seats,
                "sites": q.sites,
                "features": list(q.features),
                "description": q.description,
                "immo_addon_available": IMMO_SALE_AVAILABLE and tier in IMMO_ELIGIBLE,
            }
        )
    return {
        "currency": CURRENCY,
        "timezone": str(QUOTA_TZ),
        "quota_reset": "calendar_month",
        "trial_days": TRIAL_DAYS,
        "trial_tier": SubscriptionTier.WORKSHOP.value,
        "trial_requires_card": True,
        "overage_aud": OVERAGE_AUD,
        "overage_enabled": settings.stripe_ai_overage_enabled,
        "immo_addon": IMMO_ADDON,
        "plans_version": _PLANS.version,
        "tiers": tiers,
        "app_features": [
            {**f, "tiers": [t for t in f.get("tiers") or [] if t in offered_names]}
            for f in _PLANS.app_features
        ],
    }


def parse_tier(value: str | SubscriptionTier | None) -> SubscriptionTier:
    if isinstance(value, SubscriptionTier):
        return value
    if not value:
        return SubscriptionTier.COMMUNITY
    try:
        return SubscriptionTier(str(value).strip().upper())
    except ValueError:
        return SubscriptionTier.COMMUNITY


def quotas_for(tier: str | SubscriptionTier) -> TierQuota:
    return TIER_QUOTAS[parse_tier(tier)]


def effective_tier(
    stored: SubscriptionTier,
    *,
    billing_status: str | None = None,
    billing_grace_until: datetime | None = None,
    now: datetime | None = None,
) -> SubscriptionTier:
    """Return the entitlements tier, degrading after a past-due grace period."""
    if stored == SubscriptionTier.COMMUNITY:
        return stored
    status = (billing_status or "none").lower()
    if status in NO_ACCESS_STATUSES:
        return SubscriptionTier.COMMUNITY
    if status == "past_due":
        now = now or datetime.now(UTC)
        grace = billing_grace_until
        if grace is not None and grace.tzinfo is None:
            grace = grace.replace(tzinfo=UTC)
        if grace is None or now >= grace:
            return SubscriptionTier.COMMUNITY
    return stored


def _grace_expired(tenant: Tenant, now: datetime) -> bool:
    return (
        tenant.subscription_tier != SubscriptionTier.COMMUNITY
        and (tenant.stripe_subscription_status or "").lower() == "past_due"
        and effective_tier(
            tenant.subscription_tier,
            billing_status=tenant.stripe_subscription_status,
            billing_grace_until=tenant.billing_grace_until,
            now=now,
        )
        == SubscriptionTier.COMMUNITY
    )


def maybe_expire_grace(session: Session, tenant: Tenant, *, now: datetime | None = None) -> Tenant:
    """Persist a Community downgrade once the past-due grace window has elapsed.

    The status stays past_due and the elapsed grace date stays put: Stripe may
    still be retrying the card, so a second Checkout must stay refused, and the
    next failed retry must not start a new grace period.
    """
    now = now or datetime.now(UTC)
    if not _grace_expired(tenant, now):
        return tenant
    # A webhook may have recorded the payment since this row was read.
    session.refresh(tenant, with_for_update=True)
    if not _grace_expired(tenant, now):
        return tenant
    tenant.lease_version = int(tenant.lease_version or 0) + 1
    tenant.subscription_tier = SubscriptionTier.COMMUNITY
    tenant.immo_entitled = False
    session.add(tenant)
    log.info("tenant %s past-due grace expired; degraded to COMMUNITY", tenant.id)
    return tenant


def entitlement_for(tenant: Tenant) -> dict[str, Any]:
    tier = effective_tier(
        tenant.subscription_tier,
        billing_status=tenant.stripe_subscription_status,
        billing_grace_until=tenant.billing_grace_until,
    )
    q = quotas_for(tier)
    grace = _ts(tenant.billing_grace_until)
    if grace is not None and grace <= datetime.now(UTC):
        grace = None
    trialing = tenant.stripe_subscription_status == "trialing"
    return {
        "tier": tier.value,
        "stored_tier": tenant.subscription_tier.value,
        "billing_status": tenant.stripe_subscription_status,
        "immo_entitled": bool(tenant.immo_entitled) and tier in IMMO_ELIGIBLE,
        "lease_version": int(tenant.lease_version or 0),
        "ai_diagnoses": q.ai_diagnoses,
        "schematic_pages": q.schematic_pages,
        "seats": q.seats,
        "sites": q.sites,
        "features": list(q.features),
        # Only dates that still mean something: a grace period or trial under way.
        "billing_grace_until": grace.isoformat() if grace else None,
        "trial_ends_at": (
            tenant.trial_ends_at.isoformat() if trialing and tenant.trial_ends_at else None
        ),
        "trial_used": bool(tenant.trial_used),
    }


def map_price_ids(price_ids: list[str]) -> tuple[SubscriptionTier | None, bool]:
    """Map Stripe price IDs to a base tier and IMMO add-on flag.

    Unknown IDs are ignored. Conflicting base-tier prices raise BillingApplyError.
    Returns (None, immo) when no base-tier price is present.
    """
    settings = get_settings()
    catalog = settings.price_catalog()
    inverse: dict[str, str] = {v: k for k, v in catalog.items() if v}
    base: SubscriptionTier | None = None
    immo = False
    for pid in price_ids:
        if not pid:
            continue
        label = inverse.get(pid)
        if label is None:
            log.warning("unmapped Stripe price id %s", pid)
            continue
        if label.startswith("IMMO:"):
            immo = True
            continue
        if label in {"SEAT", "SITE", "AI_OVERAGE"}:
            continue
        tier_name = label.split(":", 1)[0]
        try:
            found = SubscriptionTier(tier_name)
        except ValueError:
            continue
        if base is not None and found != base:
            raise BillingApplyError(
                f"subscription contains conflicting tier prices {base.value} and {found.value}",
                status_code=500,
            )
        base = found
    return base, immo


def extract_price_ids(obj: dict[str, Any]) -> list[str]:
    ids: list[str] = []

    def _price(value: Any) -> None:
        if isinstance(value, str) and value:
            ids.append(value)
        elif isinstance(value, dict):
            pid = value.get("id") or value.get("price")
            if isinstance(pid, str) and pid:
                ids.append(pid)
            elif isinstance(pid, dict) and pid.get("id"):
                ids.append(str(pid["id"]))

    for key in ("items", "line_items", "lines", "display_items"):
        block = obj.get(key)
        data = block.get("data") if isinstance(block, dict) else block
        if not isinstance(data, list):
            continue
        for item in data:
            if not isinstance(item, dict):
                continue
            _price(item.get("price"))
            plan = item.get("plan")
            if isinstance(plan, dict) and plan.get("id"):
                ids.append(str(plan["id"]))

    sub = obj.get("subscription")
    if isinstance(sub, dict):
        ids.extend(extract_price_ids(sub))
    return list(dict.fromkeys(ids))


def extract_customer_and_subscription(obj: dict[str, Any]) -> tuple[str | None, str | None]:
    def _id(value: Any) -> str | None:
        if isinstance(value, str) and value:
            return value
        if isinstance(value, dict) and value.get("id"):
            return str(value["id"])
        return None

    customer = _id(obj.get("customer"))
    subscription = _id(obj.get("subscription"))
    # Newer Stripe invoice versions moved subscription under parent.
    if subscription is None and obj.get("object") == "invoice":
        parent = obj.get("parent")
        if isinstance(parent, dict) and parent.get("type") == "subscription_details":
            details = parent.get("subscription_details")
            if isinstance(details, dict):
                subscription = _id(details.get("subscription"))
    # A subscription object is its own id.
    if subscription is None and obj.get("object") == "subscription":
        subscription = _id(obj.get("id"))
    if customer is None and obj.get("object") == "customer":
        customer = _id(obj.get("id"))
    return customer, subscription


def lookup_tenant_id(
    *,
    customer_id: str | None = None,
    subscription_id: str | None = None,
    client_reference_id: str | None = None,
) -> UUID | None:
    """Resolve a tenant using the owner (bypass-RLS) connection."""
    with owner_engine().connect() as conn:
        if customer_id:
            row = conn.execute(
                text("SELECT id FROM tenants WHERE stripe_customer_id = :c"),
                {"c": customer_id},
            ).first()
            if row:
                return UUID(str(row[0]))
        if subscription_id:
            row = conn.execute(
                text("SELECT id FROM tenants WHERE stripe_subscription_id = :s"),
                {"s": subscription_id},
            ).first()
            if row:
                return UUID(str(row[0]))
        if client_reference_id:
            try:
                tid = UUID(str(client_reference_id))
            except ValueError:
                return None
            row = conn.execute(
                text("SELECT id FROM tenants WHERE id = :i"),
                {"i": tid},
            ).first()
            if row:
                return UUID(str(row[0]))
    return None


def apply_subscription_state(
    tenant: Tenant,
    *,
    tier: SubscriptionTier | None,
    immo_entitled: bool | None,
    status: str,
    customer_id: str | None,
    subscription_id: str | None,
    event_created: int,
    trial_ends_at: datetime | None = None,
) -> None:
    """Mutate tenant billing fields. Caller is responsible for the session add."""
    previous = tenant.subscription_tier
    prev_immo = bool(tenant.immo_entitled)
    if customer_id:
        tenant.stripe_customer_id = customer_id
    if subscription_id:
        tenant.stripe_subscription_id = subscription_id
    # Before the status changes: whether a grace period is already running depends on it.
    tenant.billing_grace_until = _past_due_grace(tenant) if status == "past_due" else None
    tenant.stripe_subscription_status = status
    tenant.billing_event_created = max(int(tenant.billing_event_created or 0), event_created)
    if trial_ends_at is not None:
        tenant.trial_ends_at = trial_ends_at
    if status in {"trialing", "active"} and trial_ends_at:
        tenant.trial_used = True
    if status in {"trialing"}:
        tenant.trial_used = True

    new_tier = previous
    if tier is not None:
        new_tier = tier
    new_tier = effective_tier(
        new_tier, billing_status=status, billing_grace_until=tenant.billing_grace_until
    )

    new_immo = prev_immo if immo_entitled is None else bool(immo_entitled)
    if new_tier not in IMMO_ELIGIBLE:
        new_immo = False

    downgrade = _TIER_RANK[new_tier] < _TIER_RANK[previous] or (prev_immo and not new_immo)
    if downgrade:
        tenant.lease_version = int(tenant.lease_version or 0) + 1
    tenant.subscription_tier = new_tier
    tenant.immo_entitled = new_immo


def _past_due_grace(tenant: Tenant, *, now: datetime | None = None) -> datetime:
    """When paid features stop: set by the first failure, not moved by later retries."""
    if (tenant.stripe_subscription_status or "").lower() == "past_due":
        existing = _ts(tenant.billing_grace_until)
        if existing is not None:
            return existing
    days = int(get_settings().stripe_past_due_grace_days or 7)
    return (now or datetime.now(UTC)) + timedelta(days=days)


def apply_payment_failed(
    tenant: Tenant, *, event_created: int, now: datetime | None = None
) -> None:
    tenant.billing_event_created = max(int(tenant.billing_event_created or 0), event_created)
    # A failed first payment, or one on a subscription that already lost access,
    # earns no grace period.
    if (tenant.stripe_subscription_status or "none").lower() in NOTHING_PAID_STATUSES:
        return
    tenant.billing_grace_until = _past_due_grace(tenant, now=now)
    tenant.stripe_subscription_status = "past_due"


ACTIONABLE_EVENTS = frozenset(
    {
        "checkout.session.completed",
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "customer.subscription.trial_will_end",
        "invoice.paid",
        "invoice.payment_succeeded",
        "invoice.payment_failed",
    }
)


# Events whose object is the whole subscription, in the order Stripe makes them
# when several share a second.
_SNAPSHOT_ORDER = {
    "customer.subscription.created": 0,
    "customer.subscription.updated": 1,
    "customer.subscription.deleted": 2,
}


def _latest_snapshots(
    session: Session, tenant: Tenant
) -> dict[str, tuple[tuple[int, int], dict[str, Any]]]:
    """The newest recorded state of each of the tenant's Stripe subscriptions.

    Every webhook is recorded, including ones that weren't applied, so this also
    knows about subscriptions other than the tenant's current one.
    """
    latest: dict[str, tuple[tuple[int, int], dict[str, Any]]] = {}
    rows = session.query(StripeEvent.event_type, StripeEvent.payload).filter(
        StripeEvent.tenant_id == tenant.id,
        StripeEvent.event_type.in_(list(_SNAPSHOT_ORDER)),
    )
    for event_type, payload in rows:
        obj = payload["data"]["object"]
        key = (int(payload.get("created") or 0), _SNAPSHOT_ORDER[event_type])
        sub_id = str(obj.get("id") or "")
        if sub_id not in latest or key >= latest[sub_id][0]:
            latest[sub_id] = (key, obj)
    return latest


def _switch_to_other_live_subscription(
    session: Session, tenant: Tenant, *, ended: str | None, event_created: int
) -> None:
    """Move to a duplicate subscription that still pays when the current one ends."""
    live = [
        (int(obj.get("created") or 0), obj)
        for sub_id, ((_, order), obj) in _latest_snapshots(session, tenant).items()
        if sub_id != ended
        and order != _SNAPSHOT_ORDER["customer.subscription.deleted"]
        and obj.get("status") in LIVE_STATUSES
    ]
    if not live:
        return
    _, obj = max(live, key=lambda item: item[0])
    tier, immo = map_price_ids(extract_price_ids(obj))
    if tier is None:
        return
    customer_id, subscription_id = extract_customer_and_subscription(obj)
    apply_subscription_state(
        tenant,
        tier=tier,
        immo_entitled=immo,
        status=str(obj["status"]),
        customer_id=customer_id,
        subscription_id=subscription_id,
        event_created=event_created,
        trial_ends_at=_ts(obj.get("trial_end")),
    )
    log.info("tenant %s moved to its other live subscription", tenant.id)


def _is_stale(
    tenant: Tenant,
    event_type: str,
    event_created: int,
    subscription_id: str | None,
    latest: dict[str, tuple[tuple[int, int], dict[str, Any]]],
) -> bool:
    """True when something newer has already decided what this event would change.

    Webhooks arrive in any order. A Checkout or invoice event carries no plan,
    so a newer one must not hide the subscription event that does: a snapshot of
    the current subscription is only out of date against a newer snapshot of it.
    """
    if not event_created:
        return False
    current = subscription_id is not None and subscription_id == tenant.stripe_subscription_id
    if event_type in _SNAPSHOT_ORDER:
        if current and event_type == "customer.subscription.deleted":
            return False  # Nothing follows a deletion.
        seen = latest.get(subscription_id or "")
        if seen and (event_created, _SNAPSHOT_ORDER[event_type]) < seen[0]:
            return True
        if current:
            return False
    return int(tenant.billing_event_created or 0) > event_created


def _started_after_current(session: Session, tenant: Tenant, obj: dict[str, Any]) -> bool:
    """True when this Stripe subscription was created after the tenant's current one.

    The current one's creation time comes from its recorded webhook events.
    """
    recorded = StripeEvent.payload["data"]["object"]
    row = (
        session.query(recorded["created"].astext)
        .filter(
            StripeEvent.tenant_id == tenant.id,
            StripeEvent.event_type.startswith("customer.subscription."),
            recorded["id"].astext == tenant.stripe_subscription_id,
            recorded["created"].astext.isnot(None),
        )
        .first()
    )
    current, new = _ts(row[0]) if row else None, _ts(obj.get("created"))
    return current is not None and new is not None and new > current


def _is_for_replaced_subscription(
    session: Session,
    tenant: Tenant,
    event_type: str,
    subscription_id: str | None,
    obj: dict[str, Any],
) -> bool:
    """True when the event is about a subscription other than the tenant's current one.

    Two Checkouts opened before either completes leave a workshop with two
    subscriptions. Ending or failing to pay the one we don't track must not
    touch the plan the other pays for.
    """
    current = tenant.stripe_subscription_id
    if _is_unpaid_checkout(obj):
        # If it is paid later, the subscription's own update takes over.
        status = (tenant.stripe_subscription_status or "none").lower()
        return bool(current) and subscription_id != current and status not in NOTHING_PAID_STATUSES
    if event_type == "invoice.payment_failed":
        # Also one-off invoices, and retries for a subscription that has ended.
        return subscription_id is None or subscription_id != current
    if not current or not subscription_id or subscription_id == current:
        return False
    if event_type == "customer.subscription.deleted":
        return True
    if event_type in {
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.trial_will_end",
    }:
        # Stripe sends "updated" before "deleted" (e.g. cancel at period end).
        # Applying it would make the old subscription current again, so the
        # deletion would then match. New subscriptions still take over through
        # "created" or Checkout, or here once the current one has ended.
        status = (tenant.stripe_subscription_status or "none").lower()
        if status in NOTHING_PAID_STATUSES:
            return False
        if event_type == "customer.subscription.created":
            # One that hasn't been paid for yet can't replace a plan that has.
            return obj.get("status") not in LIVE_STATUSES
        # Webhooks can arrive out of order, so a new subscription's "created"
        # may have been dropped as stale. Its next update repairs that.
        takes_over = (
            event_type == "customer.subscription.updated"
            and obj.get("status") in LIVE_STATUSES
            and not (obj.get("cancel_at_period_end") or obj.get("cancel_at"))
            and _started_after_current(session, tenant, obj)
        )
        return not takes_over
    return False


def event_already_recorded(session: Session, event_id: str) -> bool:
    return session.get(StripeEvent, event_id) is not None


def record_event(
    session: Session, event_id: str, event_type: str, tenant_id: UUID, payload: dict
) -> None:
    session.add(
        StripeEvent(
            event_id=event_id,
            tenant_id=tenant_id,
            event_type=event_type,
            payload=payload,
        )
    )


def _is_unpaid_checkout(obj: dict[str, Any]) -> bool:
    """A Checkout can complete before its payment does (bank debits, for example)."""
    return obj.get("object") == "checkout.session" and obj.get("payment_status") == "unpaid"


def _subscription_status(obj: dict[str, Any], default: str = "active") -> str:
    status = obj.get("status")
    # A Checkout Session's own status ("complete", "open") isn't the subscription's.
    if isinstance(status, str) and status and obj.get("object") != "checkout.session":
        return status
    sub = obj.get("subscription")
    if isinstance(sub, dict) and isinstance(sub.get("status"), str):
        return str(sub["status"])
    if _is_unpaid_checkout(obj):
        return "incomplete"
    return default


def _ts(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    try:
        return datetime.fromtimestamp(int(value), tz=UTC)
    except (TypeError, ValueError, OSError):
        return None


def apply_stripe_event(session: Session, event: dict[str, Any]) -> dict[str, Any]:
    """Apply one verified Stripe event inside an existing tenant_session.

    The caller must have already opened the session for the resolved tenant.
    """
    event_id = str(event.get("id") or "")
    event_type = str(event.get("type") or "")
    event_created = int(event.get("created") or 0)
    obj = event.get("data", {}).get("object") or {}
    if not isinstance(obj, dict):
        obj = {}

    if not event_id:
        raise BillingApplyError("Stripe event is missing an id", status_code=400)

    # Stripe delivers a new subscription's events at the same moment: take turns.
    tenant = session.query(Tenant).with_for_update().one_or_none()
    if tenant is None:
        raise BillingApplyError("tenant not visible in session", status_code=500)

    if event_already_recorded(session, event_id):
        return {"status": "duplicate", "event_id": event_id, "tenant_id": str(tenant.id)}

    customer_id, subscription_id = extract_customer_and_subscription(obj)
    latest = _latest_snapshots(session, tenant)

    # Stale / out-of-order events are recorded but do not rewind entitlements.
    if _is_stale(tenant, event_type, event_created, subscription_id, latest):
        record_event(session, event_id, event_type, tenant.id, event)
        return {
            "status": "stale",
            "event_id": event_id,
            "tenant_id": str(tenant.id),
            "stored_created": int(tenant.billing_event_created or 0),
        }

    if (
        event_type in {"invoice.paid", "invoice.payment_succeeded"}
        and obj.get("object") == "invoice"
    ):
        # An invoice is not a subscription snapshot. Do not let a one-off
        # payment or a delayed invoice for a replaced or cancelled subscription
        # change the current subscription state.
        if subscription_id is None or subscription_id != tenant.stripe_subscription_id:
            record_event(session, event_id, event_type, tenant.id, event)
            return {"status": "ignored", "event_id": event_id, "tenant_id": str(tenant.id)}

    if _is_for_replaced_subscription(session, tenant, event_type, subscription_id, obj):
        log.info("ignored %s for a subscription tenant %s replaced", event_type, tenant.id)
        record_event(session, event_id, event_type, tenant.id, event)
        return {"status": "ignored", "event_id": event_id, "tenant_id": str(tenant.id)}

    if obj.get("object") == "checkout.session":
        # Bind IDs first so later subscription events can resolve the tenant.
        if customer_id:
            tenant.stripe_customer_id = customer_id
        if subscription_id:
            tenant.stripe_subscription_id = subscription_id

    is_invoice = event_type.startswith("invoice.")
    snapshot = obj
    if event_type == "checkout.session.completed" and not extract_price_ids(obj):
        # Stripe leaves line items out of this event. The subscription's own
        # event has the plan, and may have been recorded already.
        snapshot = latest[subscription_id][1] if subscription_id in latest else obj
    price_ids = extract_price_ids(snapshot)
    if is_invoice and tenant.subscription_tier != SubscriptionTier.COMMUNITY:
        # Not the plan: a mid-month upgrade's invoice lists the old one and the new.
        price_ids = []
    tier: SubscriptionTier | None = None
    immo: bool | None = None
    if price_ids:
        try:
            tier, immo = map_price_ids(price_ids)
        except BillingApplyError:
            if not is_invoice:
                raise

    if event_type == "invoice.payment_failed":
        apply_payment_failed(tenant, event_created=event_created)
    elif event_type == "customer.subscription.deleted":
        apply_subscription_state(
            tenant,
            tier=SubscriptionTier.COMMUNITY,
            immo_entitled=False,
            status="canceled",
            customer_id=customer_id,
            subscription_id=subscription_id,
            event_created=event_created,
        )
        tenant.stripe_subscription_id = None
    elif event_type in ACTIONABLE_EVENTS:
        stored = (tenant.stripe_subscription_status or "none").lower()
        if is_invoice:
            # "paid" describes the invoice. A trial's opening A$0 invoice is paid too.
            status = "trialing" if stored == "trialing" else "active"
        elif event_type == "customer.subscription.trial_will_end":
            status = stored if stored != "none" else _subscription_status(obj)
        else:
            status = _subscription_status(snapshot)
            newer_payment = int(tenant.billing_event_created or 0) > event_created
            if newer_payment and (
                (stored == "past_due" and status in LIVE_STATUSES)
                or (stored == "active" and status in {"incomplete", "past_due", "unpaid"})
            ):
                # This snapshot predates a payment result we already have: take
                # its plan, keep the result.
                status = stored
        embedded = snapshot.get("subscription")
        trial_end = snapshot.get("trial_end") or (
            embedded.get("trial_end") if isinstance(embedded, dict) else None
        )
        apply_subscription_state(
            tenant,
            tier=tier,
            immo_entitled=immo,
            status=status,
            customer_id=customer_id,
            subscription_id=subscription_id,
            event_created=event_created,
            trial_ends_at=_ts(trial_end),
        )
    else:
        record_event(session, event_id, event_type, tenant.id, event)
        return {"status": "ignored", "event_id": event_id, "tenant_id": str(tenant.id)}

    if (tenant.stripe_subscription_status or "") in NO_ACCESS_STATUSES:
        _switch_to_other_live_subscription(
            session, tenant, ended=subscription_id, event_created=event_created
        )

    session.add(tenant)
    record_event(session, event_id, event_type, tenant.id, event)
    return {
        "status": "applied",
        "event_id": event_id,
        "tenant_id": str(tenant.id),
        "active_tier": effective_tier(
            tenant.subscription_tier,
            billing_status=tenant.stripe_subscription_status,
            billing_grace_until=tenant.billing_grace_until,
        ).value,
        "immo_entitled": bool(tenant.immo_entitled),
        "lease_version": int(tenant.lease_version or 0),
        "billing_status": tenant.stripe_subscription_status,
    }


def resolve_event_tenant_id(event: dict[str, Any]) -> UUID | None:
    obj = event.get("data", {}).get("object") or {}
    if not isinstance(obj, dict):
        obj = {}
    customer_id, subscription_id = extract_customer_and_subscription(obj)
    client_ref = obj.get("client_reference_id")
    if not client_ref:
        # An invoice carries its subscription's metadata, not its own.
        parent = obj.get("parent") if isinstance(obj.get("parent"), dict) else {}
        for holder in (obj, parent.get("subscription_details"), obj.get("subscription_details")):
            meta = holder.get("metadata") if isinstance(holder, dict) else None
            if isinstance(meta, dict) and meta.get("tenant_id"):
                client_ref = meta["tenant_id"]
                break
    return lookup_tenant_id(
        customer_id=customer_id,
        subscription_id=subscription_id,
        client_reference_id=str(client_ref) if client_ref else None,
    )


def charge_ai_quota(tenant_id: UUID) -> tuple[bool, int, int]:
    """Atomically consume one AI diagnosis against the monthly quota.

    Uses a single UPDATE ... RETURNING so concurrent requests cannot both
    slip under the cap. Quota months follow the calendar in Australia/Adelaide.
    When overage is enabled the increment is always allowed past the included
    cap (metered; billing of the overage itself is Stripe-side and off by default).
    """
    settings = get_settings()
    overage = bool(settings.stripe_ai_overage_enabled)
    today = today_adelaide()
    period = period_start_adelaide(today)

    with tenant_session(tenant_id) as session:
        tenant = session.get(Tenant, tenant_id)
        if tenant is None:
            return False, 0, 0
        maybe_expire_grace(session, tenant)
        session.flush()
        stored = tenant.subscription_tier
        status = tenant.stripe_subscription_status
        grace = tenant.billing_grace_until
        # Reset is done in SQL together with the increment so it stays atomic.
        limit = quotas_for(
            effective_tier(stored, billing_status=status, billing_grace_until=grace)
        ).ai_diagnoses
        # First, roll the period if needed (no increment yet). The watermark is
        # shared with schematic pages, so both counters roll together: moving it
        # without zeroing pages would carry last month's pages into this one.
        session.execute(
            text(
                """
                UPDATE tenants
                   SET ai_diagnoses_used = 0,
                       schematic_pages_used = 0,
                       ai_quota_period_start = :period
                 WHERE id = :id
                   AND (ai_quota_period_start IS NULL
                        OR ai_quota_period_start < :period)
                """
            ),
            {"id": tenant_id, "period": period},
        )
        if overage:
            row = session.execute(
                text(
                    """
                    UPDATE tenants
                       SET ai_diagnoses_used = ai_diagnoses_used + 1
                     WHERE id = :id
                 RETURNING ai_diagnoses_used
                    """
                ),
                {"id": tenant_id},
            ).first()
        else:
            row = session.execute(
                text(
                    """
                    UPDATE tenants
                       SET ai_diagnoses_used = ai_diagnoses_used + 1
                     WHERE id = :id
                       AND ai_diagnoses_used < :limit
                 RETURNING ai_diagnoses_used
                    """
                ),
                {"id": tenant_id, "limit": limit},
            ).first()
        if row is None:
            used = session.execute(
                text("SELECT ai_diagnoses_used FROM tenants WHERE id = :id"),
                {"id": tenant_id},
            ).scalar_one()
            return False, int(used), limit
        return True, int(row[0]), limit


def refund_ai_quota(tenant_id: UUID) -> int:
    """Give back one AI diagnosis reserved by ``charge_ai_quota`` when the model failed.

    Only within the same quota month; never below zero. Returns the new count.
    """
    period = current_quota_period()
    with tenant_session(tenant_id) as session:
        row = session.execute(
            text(
                """
                UPDATE tenants
                   SET ai_diagnoses_used = GREATEST(0, ai_diagnoses_used - 1)
                 WHERE id = :id
                   AND ai_quota_period_start >= :period
             RETURNING ai_diagnoses_used
                """
            ),
            {"id": tenant_id, "period": period},
        ).first()
        return int(row[0]) if row else 0


def charge_schematic_pages(tenant_id: UUID, pages: int) -> tuple[bool, int, int]:
    """Atomically consume schematic page views. ``pages`` must be >= 1."""
    if pages < 1:
        raise ValueError("pages must be >= 1")
    today = today_adelaide()
    period = period_start_adelaide(today)
    # schematic_pages_used is not reset on a dedicated period column; we
    # reuse ai_quota_period_start as the shared calendar-month watermark
    # and reset schematic usage when that month rolls.
    with tenant_session(tenant_id) as session:
        tenant = session.get(Tenant, tenant_id)
        if tenant is None:
            return False, 0, 0
        maybe_expire_grace(session, tenant)
        session.flush()
        limit = quotas_for(
            effective_tier(
                tenant.subscription_tier,
                billing_status=tenant.stripe_subscription_status,
                billing_grace_until=tenant.billing_grace_until,
            )
        ).schematic_pages
        session.execute(
            text(
                """
                UPDATE tenants
                   SET schematic_pages_used = 0,
                       ai_diagnoses_used = CASE
                         WHEN ai_quota_period_start IS NULL OR ai_quota_period_start < :period
                         THEN 0 ELSE ai_diagnoses_used END,
                       ai_quota_period_start = :period
                 WHERE id = :id
                   AND (ai_quota_period_start IS NULL
                        OR ai_quota_period_start < :period)
                """
            ),
            {"id": tenant_id, "period": period},
        )
        row = session.execute(
            text(
                """
                UPDATE tenants
                   SET schematic_pages_used = schematic_pages_used + :pages
                 WHERE id = :id
                   AND schematic_pages_used + :pages <= :limit
             RETURNING schematic_pages_used
                """
            ),
            {"id": tenant_id, "pages": pages, "limit": limit},
        ).first()
        if row is None:
            used = session.execute(
                text("SELECT schematic_pages_used FROM tenants WHERE id = :id"),
                {"id": tenant_id},
            ).scalar_one()
            return False, int(used), limit
        return True, int(row[0]), limit


def current_quota_period() -> date:
    """The first day of this quota month (calendar month in Australia/Adelaide)."""
    return period_start_adelaide(today_adelaide())


def refund_schematic_pages(
    session: Session, tenant_id: UUID, pages: int, charged_period: date | None
) -> int:
    """Give back pages charged for a file deleted in the same quota month.

    Runs inside the caller's transaction (the one deleting the file), so the
    refund and the delete commit or roll back together. Returns the pages
    refunded: 0 when the upload was charged in an earlier month, or the
    counter has already rolled to a new month.
    """
    if pages < 1 or charged_period is None:
        return 0
    period = current_quota_period()
    if charged_period != period:
        return 0
    row = session.execute(
        text(
            """
            UPDATE tenants
               SET schematic_pages_used = GREATEST(0, schematic_pages_used - :pages)
             WHERE id = :id
               AND ai_quota_period_start >= :period
         RETURNING schematic_pages_used
            """
        ),
        {"id": tenant_id, "pages": pages, "period": period},
    ).first()
    return pages if row is not None else 0


def usage_this_period(tenant: Tenant) -> tuple[int, int]:
    """(AI diagnoses, schematic pages) used this quota month.

    The counters only roll when something is next charged, so a counter whose
    watermark is from an earlier month is last month's usage: show it as 0.
    """
    start = tenant.ai_quota_period_start
    if start is None or start < current_quota_period():
        return 0, 0
    return int(tenant.ai_diagnoses_used or 0), int(tenant.schematic_pages_used or 0)


def schematic_pages_used(session: Session, tenant_id: UUID) -> int:
    """Pages used this quota month (0 if the counter is from an earlier month)."""
    row = session.execute(
        text("SELECT schematic_pages_used, ai_quota_period_start FROM tenants WHERE id = :id"),
        {"id": tenant_id},
    ).first()
    if row is None:
        return 0
    used, start = row
    # The watermark is any day in the current month once it has rolled.
    return int(used or 0) if start is not None and start >= current_quota_period() else 0


def member_count(session: Session, tenant_id: UUID) -> int:
    row = session.execute(
        text("SELECT COUNT(*) FROM tenant_memberships WHERE tenant_id = :id"),
        {"id": tenant_id},
    ).scalar_one()
    return int(row)


def seats_available(tenant: Tenant, current_members: int) -> bool:
    q = quotas_for(
        effective_tier(
            tenant.subscription_tier,
            billing_status=tenant.stripe_subscription_status,
            billing_grace_until=tenant.billing_grace_until,
        )
    )
    return current_members < q.seats
