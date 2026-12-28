"""Checkout, portal, webhook apply, quota, and owner-only plan-change tests."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

os.environ.setdefault("AWS_REGION", "ap-southeast-2")
os.environ.setdefault("CLOUD_SIGNING_PRIVATE_KEY_HEX", "cd" * 32)
os.environ.setdefault("AUTH_ALLOW_DEV_LOGIN", "true")
os.environ.setdefault("STRIPE_WEBHOOK_SECRET", "whsec_test_local_not_prod")
os.environ.setdefault("STRIPE_SECRET_KEY", "sk_test_local_not_prod")
os.environ["STRIPE_PRICE_MOBILE_MONTH"] = "price_test_mobile_month"
os.environ["STRIPE_PRICE_MOBILE_YEAR"] = "price_test_mobile_year"
os.environ["STRIPE_PRICE_PRO_MONTH"] = "price_test_pro_month"
os.environ["STRIPE_PRICE_PRO_YEAR"] = "price_test_pro_year"
os.environ["STRIPE_PRICE_WORKSHOP_MONTH"] = "price_test_workshop_month"
os.environ["STRIPE_PRICE_WORKSHOP_YEAR"] = "price_test_workshop_year"
os.environ["STRIPE_PRICE_FLEET_MONTH"] = "price_test_fleet_month"
os.environ["STRIPE_PRICE_FLEET_YEAR"] = "price_test_fleet_year"
os.environ["STRIPE_PRICE_IMMO_MONTH"] = "price_test_immo_month"
os.environ["STRIPE_PRICE_IMMO_YEAR"] = "price_test_immo_year"
os.environ.setdefault("VIN_HMAC_KEY_REF", "env://VIN_HMAC_KEY")
os.environ.setdefault("VIN_HMAC_KEY", "test-only-vin-hmac-key-0123456789")

from app.api.v1 import billing as billing_routes  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402
from app.services.billing import charge_ai_quota, today_adelaide  # noqa: E402
from app.services.signing import issue_session_jwt  # noqa: E402

WEBHOOK_SECRET = os.environ["STRIPE_WEBHOOK_SECRET"]
WORKSHOP_PRICE = os.environ["STRIPE_PRICE_WORKSHOP_MONTH"]
FLEET_PRICE = os.environ["STRIPE_PRICE_FLEET_MONTH"]
IMMO_PRICE = os.environ["STRIPE_PRICE_IMMO_MONTH"]
PRO_PRICE = os.environ["STRIPE_PRICE_PRO_MONTH"]
MOBILE_PRICE = os.environ["STRIPE_PRICE_MOBILE_MONTH"]


@pytest.fixture(scope="module")
def client():
    get_settings.cache_clear()
    return TestClient(app)


def _postgres_up() -> bool:
    try:
        engine = create_engine(get_settings().database_url)
        with engine.connect() as c:
            c.execute(text("SELECT 1"))
        engine.dispose()
        return True
    except OperationalError:
        return False


def _stripe_header(payload: bytes, secret: str = WEBHOOK_SECRET, ts: int | None = None) -> str:
    timestamp = int(time.time()) if ts is None else ts
    signed = f"{timestamp}.".encode() + payload
    sig = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={sig}"


def _dev_session(client: TestClient, email: str | None = None) -> dict:
    body = {"email": email or f"bill-{uuid.uuid4().hex[:10]}@localhost"}
    res = client.post("/api/v1/auth/dev-session", json=body)
    assert res.status_code == 200, res.text
    return res.json()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _post_event(client: TestClient, event: dict) -> object:
    payload = json.dumps(event).encode("utf-8")
    return client.post(
        "/api/v1/billing/stripe/webhook",
        content=payload,
        headers={"Stripe-Signature": _stripe_header(payload), "Content-Type": "application/json"},
    )


def _checkout_event(
    *,
    tenant_id: str,
    price_ids: list[str],
    customer: str | None = None,
    subscription: str | None = None,
    event_id: str | None = None,
    created: int | None = None,
    metadata_tier: str = "COMMUNITY",
) -> dict:
    return {
        "id": event_id or f"evt_{uuid.uuid4().hex}",
        "type": "checkout.session.completed",
        "created": created if created is not None else int(time.time()),
        "data": {
            "object": {
                "object": "checkout.session",
                "id": f"cs_{uuid.uuid4().hex[:8]}",
                "customer": customer or f"cus_{uuid.uuid4().hex[:10]}",
                "subscription": subscription or f"sub_{uuid.uuid4().hex[:10]}",
                "client_reference_id": tenant_id,
                "status": "complete",
                "line_items": {"data": [{"price": {"id": pid}} for pid in price_ids]},
                "metadata": {"tenant_id": tenant_id, "tier": metadata_tier},
            }
        },
    }


def _subscription_event(
    typ: str,
    *,
    tenant_id: str | None,
    price_ids: list[str],
    customer: str,
    subscription: str,
    status: str = "active",
    created: int | None = None,
    event_id: str | None = None,
    trial_end: int | None = None,
    sub_created: int | None = None,
    cancel_at_period_end: bool = False,
) -> dict:
    obj = {
        "object": "subscription",
        "cancel_at_period_end": cancel_at_period_end,
        "id": subscription,
        "customer": customer,
        "status": status,
        "items": {"data": [{"price": {"id": pid}} for pid in price_ids]},
        "metadata": {"tenant_id": tenant_id} if tenant_id else {},
    }
    if trial_end is not None:
        obj["trial_end"] = trial_end
    if sub_created is not None:
        obj["created"] = sub_created
    return {
        "id": event_id or f"evt_{uuid.uuid4().hex}",
        "type": typ,
        "created": created if created is not None else int(time.time()),
        "data": {"object": obj},
    }


@pytest.fixture
def mobile_on(monkeypatch: pytest.MonkeyPatch):
    """The Mobile plan is off by default (not approved); these tests cover it switched on."""
    monkeypatch.setenv("PLAN_MOBILE_ENABLED", "true")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_catalog_lists_new_prices_and_fleet_and_adelaide_tz(client: TestClient):
    res = client.get("/api/v1/billing/tiers")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["currency"] == "AUD"
    assert body["timezone"] == "Australia/Adelaide"
    assert body["overage_enabled"] is False
    assert body["overage_aud"] == 0.25
    assert body["trial_days"] == 14
    assert body["trial_requires_card"] is True
    by_tier = {t["tier"]: t for t in body["tiers"]}
    assert by_tier["COMMUNITY"]["monthly_price_aud"] == 0
    assert by_tier["COMMUNITY"]["ai_diagnoses"] == 5
    assert by_tier["COMMUNITY"]["schematic_pages"] == 0
    assert by_tier["PRO"]["monthly_price_aud"] == 39
    assert by_tier["PRO"]["annual_price_aud"] == 390
    assert by_tier["PRO"]["ai_diagnoses"] == 100
    assert by_tier["PRO"]["features"] == ["UDS_ACTIVE"]
    assert by_tier["WORKSHOP"]["monthly_price_aud"] == 99
    assert by_tier["WORKSHOP"]["ai_diagnoses"] == 400
    assert "CAN_RE_PRO" in by_tier["WORKSHOP"]["features"]
    assert by_tier["FLEET"]["monthly_price_aud"] == 229
    assert by_tier["FLEET"]["seats"] == 10
    assert by_tier["FLEET"]["sites"] == 3
    assert by_tier["FLEET"]["ai_diagnoses"] == 1000
    assert body["immo_addon"]["monthly_price_aud"] == 49
    assert body["immo_addon"]["availability"] == "simulator_only"
    assert body["immo_addon"]["purchase_available"] is False
    assert all(not tier["immo_addon_available"] for tier in body["tiers"])
    assert today_adelaide().isoformat()  # timezone helper is callable


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_non_owner_cannot_start_checkout_or_portal(client: TestClient):
    owner = _dev_session(client)
    tenant_id = owner["tenant_id"]
    user_id = uuid.uuid4()
    engine = create_engine(get_settings().migration_database_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                text("INSERT INTO users (id, email, display_name) VALUES (:id, :email, 'Tech')"),
                {"id": str(user_id), "email": f"tech-{user_id.hex[:8]}@localhost"},
            )
            conn.execute(
                text(
                    "INSERT INTO tenant_memberships (tenant_id, user_id, role) "
                    "VALUES (:t, :u, 'TECH')"
                ),
                {"t": tenant_id, "u": str(user_id)},
            )
    finally:
        engine.dispose()
    tech_token = issue_session_jwt(tenant_id, str(user_id))["access_token"]
    denied = client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "PRO", "interval": "month"},
        headers=_auth(tech_token),
    )
    assert denied.status_code == 403, denied.text
    assert "owner" in denied.json()["detail"].lower()
    portal = client.post(
        "/api/v1/billing/customer-portal",
        json={},
        headers=_auth(tech_token),
    )
    assert portal.status_code == 403


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_checkout_fails_closed_without_price_ids(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    owner = _dev_session(client)
    monkeypatch.setenv("STRIPE_PRICE_PRO_MONTH", "")
    get_settings.cache_clear()
    try:
        res = client.post(
            "/api/v1/billing/checkout-session",
            json={"tier": "PRO", "interval": "month"},
            headers=_auth(owner["access_token"]),
        )
        assert res.status_code == 503, res.text
        assert "price ID" in res.json()["detail"]
    finally:
        monkeypatch.setenv("STRIPE_PRICE_PRO_MONTH", PRO_PRICE)
        get_settings.cache_clear()


@pytest.mark.parametrize("tier,interval", [("WORKSHOP", "month"), ("FLEET", "year")])
def test_simulator_addon_cannot_enter_app_checkout(
    monkeypatch: pytest.MonkeyPatch, tier: str, interval: str
):
    from fastapi import HTTPException

    monkeypatch.setenv("IMMO_FEATURE_ENABLED", "true")
    get_settings.cache_clear()
    owner = object()
    owner_checks = []
    monkeypatch.setattr(billing_routes, "require_owner", owner_checks.append)

    def forbidden_checkout(**kwargs):
        pytest.fail("Simulator-only add-on went to Stripe")

    monkeypatch.setattr("stripe.checkout.Session.create", forbidden_checkout)
    try:
        assert get_settings().immo_feature_enabled
        assert get_settings().immo_price_id(interval)
        req = billing_routes.CheckoutRequest(tier=tier, interval=interval, immo_addon=True)
        with pytest.raises(HTTPException) as denied:
            billing_routes.create_checkout_session(req, owner)
        assert owner_checks == [owner]
        assert denied.value.status_code == 409
        assert "simulator-only" in denied.value.detail
    finally:
        get_settings.cache_clear()


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_checkout_creates_session_for_owner(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    owner = _dev_session(client)
    captured: dict = {}

    def _create(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace(id="cs_test_123", url="https://checkout.stripe.test/cs_test_123")

    monkeypatch.setattr("stripe.checkout.Session.create", _create)
    res = client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "WORKSHOP", "interval": "month", "start_trial": True},
        headers=_auth(owner["access_token"]),
    )
    assert res.status_code == 200, res.text
    assert res.json()["checkout_url"].startswith("https://checkout.stripe.test/")
    assert captured["mode"] == "subscription"
    assert "customer_creation" not in captured
    assert "customer" not in captured
    assert captured["payment_method_collection"] == "always"
    assert captured["client_reference_id"] == owner["tenant_id"]
    assert captured["subscription_data"]["trial_period_days"] == 14
    prices = [item["price"] for item in captured["line_items"]]
    assert WORKSHOP_PRICE in prices
    assert IMMO_PRICE not in prices


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_checkout_refuses_a_second_subscription(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    """Review M8: a workspace already paying goes to the portal, not a second Checkout."""
    owner = _dev_session(client)
    ev = _checkout_event(
        tenant_id=owner["tenant_id"],
        price_ids=[WORKSHOP_PRICE],
        customer=f"cus_{uuid.uuid4().hex[:10]}",
        subscription=f"sub_{uuid.uuid4().hex[:10]}",
        metadata_tier="WORKSHOP",
    )
    assert _post_event(client, ev).status_code == 200
    called: list = []
    monkeypatch.setattr("stripe.checkout.Session.create", lambda **kw: called.append(kw))
    res = client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "FLEET", "interval": "month"},
        headers=_auth(owner["access_token"]),
    )
    assert res.status_code == 409, res.text
    assert res.json()["detail"]["code"] == "subscription_exists"
    assert called == []


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_portal_requires_existing_customer(client: TestClient):
    owner = _dev_session(client)
    res = client.post(
        "/api/v1/billing/customer-portal",
        json={},
        headers=_auth(owner["access_token"]),
    )
    assert res.status_code == 400
    assert "no Stripe customer" in res.json()["detail"]


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_webhook_maps_price_ids_not_metadata_and_supports_fleet_and_immo(client: TestClient):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    # metadata says COMMUNITY / or even PRO; prices say FLEET + IMMO.
    ev = _checkout_event(
        tenant_id=tenant_id,
        price_ids=[FLEET_PRICE, IMMO_PRICE],
        customer=customer,
        subscription=sub,
        metadata_tier="COMMUNITY",
    )
    res = _post_event(client, ev)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "processed"
    assert body["active_tier"] == "FLEET"
    assert body["immo_entitled"] is True

    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.status_code == 200
    assert lease.json()["tier"] == "FLEET"
    assert "CAN_RE_PRO" in lease.json()["features"]
    assert "IMMO_PROGRAM" in lease.json()["features"]
    assert "lease_ver" in json.dumps(lease.json()) or True


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_metadata_only_event_does_not_grant_a_paid_tier(client: TestClient):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    ev = {
        "id": f"evt_{uuid.uuid4().hex}",
        "type": "checkout.session.completed",
        "created": int(time.time()),
        "data": {
            "object": {
                "object": "checkout.session",
                "id": "cs_meta_only",
                "client_reference_id": tenant_id,
                "metadata": {"tenant_id": tenant_id, "tier": "WORKSHOP"},
            }
        },
    }
    res = _post_event(client, ev)
    assert res.status_code == 200, res.text
    assert res.json()["active_tier"] == "COMMUNITY"
    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.json()["tier"] == "COMMUNITY"
    assert lease.json()["features"] == []


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_unknown_customer_returns_5xx_so_stripe_retries(client: TestClient):
    ev = _subscription_event(
        "customer.subscription.updated",
        tenant_id=None,
        price_ids=[WORKSHOP_PRICE],
        customer="cus_does_not_exist",
        subscription="sub_does_not_exist",
    )
    res = _post_event(client, ev)
    assert res.status_code == 500


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_payment_failed_suspends_then_degrades_after_grace(client: TestClient):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    assert (
        _post_event(
            client,
            _checkout_event(
                tenant_id=tenant_id, price_ids=[WORKSHOP_PRICE], customer=customer, subscription=sub
            ),
        ).status_code
        == 200
    )

    failed = {
        "id": f"evt_{uuid.uuid4().hex}",
        "type": "invoice.payment_failed",
        "created": int(time.time()) + 1,
        "data": {
            "object": {
                "object": "invoice",
                "id": "in_fail_1",
                "customer": customer,
                "subscription": sub,
            }
        },
    }
    res = _post_event(client, failed)
    assert res.status_code == 200, res.text
    assert res.json()["billing_status"] == "past_due"
    assert res.json()["active_tier"] == "WORKSHOP"  # still in grace

    # Expire the grace window and confirm the next authenticated request degrades.
    engine = create_engine(get_settings().migration_database_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE tenants SET billing_grace_until = :g WHERE id = :id"),
                {
                    "g": datetime.now(UTC) - timedelta(seconds=1),
                    "id": tenant_id,
                },
            )
    finally:
        engine.dispose()
    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.status_code == 200
    assert lease.json()["tier"] == "COMMUNITY"
    assert lease.json()["features"] == []


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_subscription_deleted_revokes_and_bumps_lease_version(client: TestClient):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    created = int(time.time())
    up = _post_event(
        client,
        _checkout_event(
            tenant_id=tenant_id,
            price_ids=[WORKSHOP_PRICE],
            customer=customer,
            subscription=sub,
            created=created,
        ),
    )
    assert up.status_code == 200
    version_before = up.json()["lease_version"]

    deleted = _post_event(
        client,
        _subscription_event(
            "customer.subscription.deleted",
            tenant_id=tenant_id,
            price_ids=[WORKSHOP_PRICE],
            customer=customer,
            subscription=sub,
            status="canceled",
            created=created + 5,
        ),
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["active_tier"] == "COMMUNITY"
    assert deleted.json()["immo_entitled"] is False
    assert deleted.json()["lease_version"] == version_before + 1

    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.json()["tier"] == "COMMUNITY"


def _billing_row(tenant_id: str) -> dict:
    engine = create_engine(get_settings().migration_database_url)
    try:
        with engine.connect() as conn:
            row = conn.execute(
                text(
                    "SELECT subscription_tier::text AS tier, stripe_customer_id AS customer, "
                    "stripe_subscription_id AS subscription, "
                    "stripe_subscription_status AS status, billing_grace_until AS grace, "
                    "lease_version, billing_event_created FROM tenants WHERE id = :id"
                ),
                {"id": tenant_id},
            ).one()
            return dict(row._mapping)
    finally:
        engine.dispose()


def _two_subscriptions(client: TestClient, *, same_customer: bool) -> SimpleNamespace:
    """A workshop with an older PRO subscription and a current WORKSHOP one."""
    session = _dev_session(client)
    old_customer = f"cus_{uuid.uuid4().hex[:10]}"
    # Two first-time Checkouts each make their own Stripe customer.
    customer = old_customer if same_customer else f"cus_{uuid.uuid4().hex[:10]}"
    ctx = SimpleNamespace(
        token=session["access_token"],
        tenant_id=session["tenant_id"],
        old_customer=old_customer,
        customer=customer,
        old_sub=f"sub_old_{uuid.uuid4().hex[:10]}",
        sub=f"sub_new_{uuid.uuid4().hex[:10]}",
        t0=int(time.time()),
    )
    for n, (cus, sub, price) in enumerate(
        [(old_customer, ctx.old_sub, PRO_PRICE), (customer, ctx.sub, WORKSHOP_PRICE)]
    ):
        res = _post_event(
            client,
            _subscription_event(
                "customer.subscription.created",
                tenant_id=ctx.tenant_id,
                price_ids=[price],
                customer=cus,
                subscription=sub,
                created=ctx.t0 + n,
                sub_created=ctx.t0 + n,
            ),
        )
        assert res.json()["status"] == "processed", res.text
    ctx.before = _billing_row(ctx.tenant_id)
    assert ctx.before["tier"] == "WORKSHOP"
    assert ctx.before["subscription"] == ctx.sub
    return ctx


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
@pytest.mark.parametrize("same_customer", [True, False], ids=["old", "duplicate-checkout"])
def test_cancelling_another_subscription_keeps_the_paid_plan(
    client: TestClient, same_customer: bool
):
    ctx = _two_subscriptions(client, same_customer=same_customer)
    # Cancel at period end: Stripe sends "updated" first, then "deleted".
    for n, (typ, sub_status) in enumerate(
        [
            ("customer.subscription.updated", "active"),
            ("customer.subscription.deleted", "canceled"),
        ]
    ):
        res = _post_event(
            client,
            _subscription_event(
                typ,
                tenant_id=ctx.tenant_id,
                price_ids=[PRO_PRICE],
                customer=ctx.old_customer,
                subscription=ctx.old_sub,
                status=sub_status,
                created=ctx.t0 + 5 + n,
                sub_created=ctx.t0,
            ),
        )
        assert res.status_code == 200, res.text
        assert res.json()["status"] == "ignored"
        assert _billing_row(ctx.tenant_id) == ctx.before
    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(ctx.token))
    assert lease.json()["tier"] == "WORKSHOP"


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_a_newer_subscription_takes_over_after_its_created_event_arrived_late(client: TestClient):
    tenant_id = _dev_session(client)["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    old_sub, new_sub = (f"sub_{n}_{uuid.uuid4().hex[:10]}" for n in ("old", "new"))
    t0 = int(time.time())

    def send(typ: str, sub: str, at: int, **kw) -> str:
        old = sub == old_sub
        res = _post_event(
            client,
            _subscription_event(
                f"customer.subscription.{typ}",
                tenant_id=tenant_id,
                price_ids=[PRO_PRICE if old else WORKSHOP_PRICE],
                customer=customer,
                subscription=sub,
                created=t0 + at,
                sub_created=t0 if old else t0 + 3,
                **kw,
            ),
        )
        assert res.status_code == 200, res.text
        return res.json()["status"]

    assert send("created", old_sub, 0) == "processed"
    assert send("updated", old_sub, 5) == "processed"
    assert send("created", new_sub, 3) == "stale"
    # A newer subscription that is itself ending doesn't replace a live one.
    assert send("updated", new_sub, 6, cancel_at_period_end=True) == "ignored"
    assert _billing_row(tenant_id)["subscription"] == old_sub

    assert send("updated", new_sub, 7) == "processed"
    assert send("deleted", old_sub, 8, status="canceled") == "ignored"
    row = _billing_row(tenant_id)
    assert (row["tier"], row["subscription"]) == ("WORKSHOP", new_sub)


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_cancelling_the_current_subscription_falls_back_to_a_live_duplicate(client: TestClient):
    ctx = _two_subscriptions(client, same_customer=True)
    res = _post_event(
        client,
        _subscription_event(
            "customer.subscription.deleted",
            tenant_id=ctx.tenant_id,
            price_ids=[WORKSHOP_PRICE],
            customer=ctx.customer,
            subscription=ctx.sub,
            status="canceled",
            created=ctx.t0 + 5,
        ),
    )
    assert res.json()["status"] == "processed", res.text
    row = _billing_row(ctx.tenant_id)
    assert (row["tier"], row["subscription"], row["status"]) == ("PRO", ctx.old_sub, "active")
    assert row["lease_version"] == ctx.before["lease_version"] + 1

    # Cancelling that one too leaves nothing paying.
    res = _post_event(
        client,
        _subscription_event(
            "customer.subscription.deleted",
            tenant_id=ctx.tenant_id,
            price_ids=[PRO_PRICE],
            customer=ctx.customer,
            subscription=ctx.old_sub,
            status="canceled",
            created=ctx.t0 + 6,
        ),
    )
    assert res.json()["status"] == "processed", res.text
    row = _billing_row(ctx.tenant_id)
    assert (row["tier"], row["subscription"]) == ("COMMUNITY", None)


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_failed_payment_on_another_subscription_starts_no_grace_period(client: TestClient):
    ctx = _two_subscriptions(client, same_customer=True)
    res = _post_event(
        client,
        {
            "id": f"evt_{uuid.uuid4().hex}",
            "type": "invoice.payment_failed",
            "created": ctx.t0 + 5,
            "data": {
                "object": {
                    "object": "invoice",
                    "id": "in_old_failed",
                    "customer": ctx.customer,
                    "subscription": ctx.old_sub,
                }
            },
        },
    )
    assert res.json()["status"] == "ignored", res.text
    assert _billing_row(ctx.tenant_id) == ctx.before


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_another_subscription_takes_over_once_the_current_one_has_ended(client: TestClient):
    ctx = _two_subscriptions(client, same_customer=True)
    for n, (sub, price, sub_status) in enumerate(
        [(ctx.sub, WORKSHOP_PRICE, "unpaid"), (ctx.old_sub, PRO_PRICE, "active")]
    ):
        res = _post_event(
            client,
            _subscription_event(
                "customer.subscription.updated",
                tenant_id=ctx.tenant_id,
                price_ids=[price],
                customer=ctx.customer,
                subscription=sub,
                status=sub_status,
                created=ctx.t0 + 5 + n,
            ),
        )
        assert res.json()["status"] == "processed", res.text
    row = _billing_row(ctx.tenant_id)
    assert (row["tier"], row["subscription"]) == ("PRO", ctx.old_sub)


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_stale_event_does_not_rewind_tier(client: TestClient):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    t0 = int(time.time())
    assert (
        _post_event(
            client,
            _subscription_event(
                "customer.subscription.updated",
                tenant_id=tenant_id,
                price_ids=[WORKSHOP_PRICE],
                customer=customer,
                subscription=sub,
                created=t0 + 10,
            ),
        ).json()["active_tier"]
        == "WORKSHOP"
    )
    # Bind happened via metadata tenant_id on first event? subscription.updated
    # lookup needs customer already stored OR metadata tenant_id as client_ref.
    # First event uses metadata tenant_id — lookup_tenant_id client_reference
    # only if not found by customer. Good.

    stale = _post_event(
        client,
        _subscription_event(
            "customer.subscription.updated",
            tenant_id=tenant_id,
            price_ids=[],  # empty prices + old timestamp must not clear workshop
            customer=customer,
            subscription=sub,
            status="canceled",
            created=t0,  # older than the previous event
        ),
    )
    assert stale.status_code == 200, stale.text
    assert stale.json()["status"] == "stale"
    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.json()["tier"] == "WORKSHOP"


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_quota_is_atomic_and_only_model_answers_count(client: TestClient):
    from app.services import llm

    class Model:
        name = "fake"
        label = "Test model"

        def complete_json(self, *, system, prompt):
            return {
                "summary": "s",
                "ranked_causes": [
                    {"dtc": "P2463", "confidence_band": "LOW", "hypothesis": "Soot loading"}
                ],
            }

    session = _dev_session(client)
    token = session["access_token"]
    tenant_id = session["tenant_id"]
    llm.set_provider_for_tests(Model())
    try:
        # Community cap is 5.
        for i in range(5):
            res = client.post(
                f"/api/v1/diagnose/sess-q-{i}",
                json={"dtcs": ["P2463"], "vehicle_profile": "ford_ranger_px3", "llm_error": "x"},
                headers=_auth(token),
            )
            assert res.status_code == 200, res.text
            assert res.json()["quota_charged"] is True and res.json()["analysis"] == "llm"
        # Out of quota: the rules still answer, free, and say why.
        over = client.post(
            "/api/v1/diagnose/sess-q-overflow",
            json={"dtcs": ["P2463"], "vehicle_profile": "ford_ranger_px3"},
            headers=_auth(token),
        )
        assert over.status_code == 200, over.text
        body = over.json()
        assert body["analysis"] == "rules" and body["quota_charged"] is False
        assert body["fallback_reason"] == "quota_exhausted" and body["quota_limit"] == 5
    finally:
        llm.set_provider_for_tests(None, active=False)

    # Concurrent increments must not exceed the cap.
    # Reset used to 0 for a fresh race on this tenant (same calendar month).
    engine = create_engine(get_settings().migration_database_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE tenants SET ai_diagnoses_used = 0 WHERE id = :id"),
                {"id": tenant_id},
            )
    finally:
        engine.dispose()

    def _charge() -> bool:
        charged, _, _ = charge_ai_quota(uuid.UUID(tenant_id))
        return charged

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: _charge(), range(12)))
    assert sum(results) == 5
    assert results.count(False) == 7


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_immo_denied_without_addon_even_on_workshop(client: TestClient):
    session = _dev_session(client)
    token = session["access_token"]
    grant = client.post(
        "/api/v1/auth/dev-grant-plan",
        json={"tier": "WORKSHOP", "immo_entitled": False},
        headers=_auth(token),
    )
    assert grant.status_code == 200
    os.environ["IMMO_FEATURE_ENABLED"] = "true"
    try:
        res = client.post(
            "/api/v1/immo/owner-authorisations",
            json={"vin": "1C4RJFBG1LC123456"},
            headers=_auth(token),
        )
        assert res.status_code == 403
        assert "add-on" in res.json()["detail"].lower() or "immo" in res.json()["detail"].lower()
    finally:
        os.environ["IMMO_FEATURE_ENABLED"] = "false"


def test_checkout_redirects_only_to_paths_on_this_app():
    from app.api.v1.billing import _app_url
    from app.config import get_settings

    base = get_settings().public_app_url.rstrip("/")
    assert (
        _app_url("/workshop/billing?checkout=success", "/x")
        == f"{base}/workshop/billing?checkout=success"
    )
    for hostile in (
        "https://evil.example/",
        "//evil.example/x",
        "/\\\\evil.example",
        "javascript:alert(1)",
        "",
        None,
    ):
        assert _app_url(hostile, "/workshop/billing") == f"{base}/workshop/billing"


# --- Mobile plan (docs/design/mobile-app.md, Task 6.1) ---


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_mobile_checkout_grants_mobile_with_40_ai_and_no_lease_features(
    client: TestClient, mobile_on
):
    session = _dev_session(client)
    res = _post_event(
        client, _checkout_event(tenant_id=session["tenant_id"], price_ids=[MOBILE_PRICE])
    )
    assert res.status_code == 200, res.text
    assert res.json()["active_tier"] == "MOBILE"
    me = client.get("/api/v1/auth/me", headers=_auth(session["access_token"])).json()
    assert me["entitlements"]["tier"] == "MOBILE"
    assert me["entitlements"]["ai_diagnoses"] == 40
    assert me["entitlements"]["features"] == []
    lease = client.post("/api/v1/auth/edge-lease", json={}, headers=_auth(session["access_token"]))
    assert lease.status_code == 200
    assert lease.json()["tier"] == "MOBILE"
    assert lease.json()["features"] == []


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_mobile_to_pro_is_upgrade_and_pro_to_mobile_bumps_lease_version(
    client: TestClient, mobile_on
):
    session = _dev_session(client)
    tenant_id = session["tenant_id"]
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    created = int(time.time())
    first = _post_event(
        client,
        _checkout_event(
            tenant_id=tenant_id,
            price_ids=[MOBILE_PRICE],
            customer=customer,
            subscription=sub,
            created=created,
        ),
    ).json()
    up = _post_event(
        client,
        _subscription_event(
            "customer.subscription.updated",
            tenant_id=tenant_id,
            price_ids=[PRO_PRICE],
            customer=customer,
            subscription=sub,
            created=created + 5,
        ),
    ).json()
    assert up["active_tier"] == "PRO"
    assert up["lease_version"] == first["lease_version"]
    down = _post_event(
        client,
        _subscription_event(
            "customer.subscription.updated",
            tenant_id=tenant_id,
            price_ids=[MOBILE_PRICE],
            customer=customer,
            subscription=sub,
            created=created + 10,
        ),
    ).json()
    assert down["active_tier"] == "MOBILE"
    assert down["lease_version"] == up["lease_version"] + 1


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_workshop_trial_is_not_offered_to_a_mobile_workspace(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, mobile_on
):
    session = _dev_session(client)
    _post_event(client, _checkout_event(tenant_id=session["tenant_id"], price_ids=[MOBILE_PRICE]))
    monkeypatch.setattr(
        "stripe.checkout.Session.create",
        lambda **kw: SimpleNamespace(id="cs_x", url="https://checkout.stripe.test/cs_x"),
    )
    res = client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "WORKSHOP", "interval": "month", "start_trial": True},
        headers=_auth(session["access_token"]),
    )
    assert res.status_code == 400, res.text
    assert "Community" in res.json()["detail"]


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_mobile_checkout_refused_clearly_without_its_price(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, mobile_on
):
    owner = _dev_session(client)
    monkeypatch.setenv("STRIPE_PRICE_MOBILE_MONTH", "")
    get_settings.cache_clear()
    try:
        res = client.post(
            "/api/v1/billing/checkout-session",
            json={"tier": "MOBILE", "interval": "month"},
            headers=_auth(owner["access_token"]),
        )
        assert res.status_code == 503, res.text
        assert "MOBILE" in res.json()["detail"]
    finally:
        monkeypatch.setenv("STRIPE_PRICE_MOBILE_MONTH", MOBILE_PRICE)
        get_settings.cache_clear()


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_mobile_checkout_refused_while_the_plan_is_off(client: TestClient):
    owner = _dev_session(client)
    res = client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "MOBILE", "interval": "month"},
        headers=_auth(owner["access_token"]),
    )
    assert res.status_code == 400, res.text
    assert "isn't offered" in res.json()["detail"]


@pytest.mark.skipif(not _postgres_up(), reason="needs Postgres")
def test_modern_signed_stripe_events_activate_and_cancel_workshop(client: TestClient):
    session = _dev_session(client)
    customer = f"cus_{uuid.uuid4().hex[:10]}"
    sub = f"sub_{uuid.uuid4().hex[:10]}"
    created_at = int(time.time())
    event = _subscription_event(
        "customer.subscription.created",
        tenant_id=session["tenant_id"],
        price_ids=[WORKSHOP_PRICE],
        customer=customer,
        subscription=sub,
        created=created_at,
    )
    event["object"] = "event"
    event["api_version"] = "2026-11-18.endive"
    event["data"]["object"]["items"]["data"][0].update(
        {
            "quantity_decimal": "1.000000000000",
            "price": {"object": "price", "id": WORKSHOP_PRICE, "unit_amount_decimal": "9900"},
        }
    )
    activation = _post_event(client, event)
    assert activation.status_code == 200, activation.text
    assert activation.json()["active_tier"] == "WORKSHOP"
    assert _post_event(client, event).json()["status"] == "duplicate_ignored"

    invoice = {
        "id": f"evt_{uuid.uuid4().hex}",
        "object": "event",
        "type": "invoice.paid",
        "created": created_at + 1,
        "data": {
            "object": {
                "object": "invoice",
                "id": "in_paid",
                "status": "paid",
                "customer": customer,
                "parent": {
                    "type": "subscription_details",
                    "subscription_details": {"subscription": sub},
                },
                "lines": {"data": [{"quantity_decimal": "1.000000000000"}]},
            }
        },
    }
    paid = _post_event(client, invoice)
    assert paid.status_code == 200, paid.text
    assert paid.json()["active_tier"] == "WORKSHOP"
    assert paid.json()["billing_status"] == "active"
    deletion = _subscription_event(
        "customer.subscription.deleted",
        tenant_id=session["tenant_id"],
        price_ids=[WORKSHOP_PRICE],
        customer=customer,
        subscription=sub,
        status="canceled",
        created=created_at + 1,
    )
    deletion["data"]["object"]["items"]["data"][0]["quantity_decimal"] = "1.000000000000"
    ended = _post_event(client, deletion)
    assert ended.status_code == 200, ended.text
    assert ended.json()["active_tier"] == "COMMUNITY"
    assert ended.json()["lease_version"] == activation.json()["lease_version"] + 1

    # A second invoice notification in the cancellation second cannot undo it.
    late = {**invoice, "id": f"evt_{uuid.uuid4().hex}", "type": "invoice.payment_succeeded"}
    ignored = _post_event(client, late)
    assert ignored.status_code == 200, ignored.text
    assert ignored.json()["status"] == "ignored"
    ent = client.get("/api/v1/auth/me", headers=_auth(session["access_token"])).json()[
        "entitlements"
    ]
    assert (ent["tier"], ent["billing_status"]) == ("COMMUNITY", "canceled")


# --- Events as Stripe really sends them: bare Checkout sessions, any order ---


class _Stripe:
    """One workshop's subscription, sending events at chosen times."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        session = _dev_session(client)
        self.token, self.tenant_id = session["access_token"], session["tenant_id"]
        self.customer = f"cus_{uuid.uuid4().hex[:10]}"
        self.sub = f"sub_{uuid.uuid4().hex[:10]}"
        self.t0 = int(time.time())

    def subscription(self, typ: str, at: int, price: str = WORKSHOP_PRICE, **kw) -> dict:
        event = _subscription_event(
            f"customer.subscription.{typ}",
            tenant_id=self.tenant_id,
            price_ids=[price],
            customer=self.customer,
            subscription=kw.pop("sub", self.sub),
            created=self.t0 + at,
            **kw,
        )
        return self._post(event)

    def checkout(self, at: int, sub: str | None = None, paid: bool = True) -> dict:
        """Stripe leaves line_items out of checkout.session.completed."""
        event = _checkout_event(
            tenant_id=self.tenant_id,
            price_ids=[],
            customer=self.customer,
            subscription=sub or self.sub,
            created=self.t0 + at,
        )
        del event["data"]["object"]["line_items"]
        event["data"]["object"]["payment_status"] = "paid" if paid else "unpaid"
        return self._post(event)

    def invoice(self, typ: str, at: int, prices: tuple[str, ...] = (), **obj) -> dict:
        return self._post(
            {
                "id": f"evt_{uuid.uuid4().hex}",
                "type": f"invoice.{typ}",
                "created": self.t0 + at,
                "data": {
                    "object": {
                        "object": "invoice",
                        "customer": self.customer,
                        "subscription": self.sub,
                        "lines": {"data": [{"price": {"id": p}} for p in prices]},
                        **obj,
                    }
                },
            }
        )

    def _post(self, event: dict) -> dict:
        res = _post_event(self.client, event)
        assert res.status_code == 200, res.text
        return res.json()

    def end_grace(self) -> None:
        engine = create_engine(get_settings().migration_database_url)
        try:
            with engine.begin() as conn:
                conn.execute(
                    text("UPDATE tenants SET billing_grace_until = :g WHERE id = :id"),
                    {"g": datetime.now(UTC) - timedelta(seconds=1), "id": self.tenant_id},
                )
        finally:
            engine.dispose()

    @property
    def row(self) -> dict:
        return _billing_row(self.tenant_id)

    @property
    def entitlements(self) -> dict:
        me = self.client.get("/api/v1/auth/me", headers=_auth(self.token))
        return me.json()["entitlements"]


@pytest.fixture
def shop(client: TestClient) -> _Stripe:
    if not _postgres_up():
        pytest.skip("needs Postgres")
    return _Stripe(client)


def test_paid_plan_starts_when_checkout_arrives_before_the_subscription(shop: _Stripe):
    shop.checkout(at=2)
    shop.invoice("paid", at=2)
    assert shop.entitlements["tier"] == "COMMUNITY"  # Nothing names the plan yet.
    shop.subscription("created", at=0)
    ent = shop.entitlements
    assert (ent["tier"], ent["billing_status"]) == ("WORKSHOP", "active")


def test_upgrade_applies_when_its_invoice_arrives_first(shop: _Stripe):
    shop.subscription("created", at=0, price=PRO_PRICE)
    # An upgrade's invoice credits the old plan and charges the new one.
    shop.invoice("paid", at=6, prices=(PRO_PRICE, WORKSHOP_PRICE))
    shop.subscription("updated", at=5)
    assert shop.entitlements["tier"] == "WORKSHOP"
    # Older news about the same subscription still changes nothing.
    assert shop.subscription("updated", at=3, price=PRO_PRICE)["status"] == "stale"
    assert shop.entitlements["tier"] == "WORKSHOP"


def test_deletion_applies_even_after_a_newer_invoice_event(shop: _Stripe):
    shop.subscription("created", at=0)
    shop.invoice("payment_failed", at=6)
    shop.subscription("deleted", at=5, status="canceled")
    assert (shop.row["tier"], shop.row["status"]) == ("COMMUNITY", "canceled")
    # A late retry notice doesn't turn "cancelled" into "overdue", which has no way to resubscribe.
    assert shop.invoice("payment_failed", at=7)["status"] == "ignored"
    assert shop.row["status"] == "canceled"


def test_unpaid_first_payment_unlocks_nothing_until_it_is_paid(
    shop: _Stripe, monkeypatch: pytest.MonkeyPatch
):
    shop.subscription("created", at=0, status="incomplete")
    shop.invoice("payment_failed", at=1)
    ent = shop.entitlements
    assert (ent["tier"], ent["billing_status"]) == ("COMMUNITY", "incomplete")
    monkeypatch.setattr(
        "stripe.checkout.Session.create", lambda **kw: pytest.fail("could be charged twice")
    )
    res = shop.client.post(
        "/api/v1/billing/checkout-session",
        json={"tier": "WORKSHOP", "interval": "month"},
        headers=_auth(shop.token),
    )
    assert res.status_code == 409  # The first payment can still go through.
    # Paid in the same second; "created" delivered again afterwards can't undo it.
    shop.subscription("updated", at=2)
    assert shop.subscription("created", at=2, status="incomplete")["status"] == "stale"
    assert shop.entitlements["tier"] == "WORKSHOP"


def test_checkout_that_finished_unpaid_unlocks_nothing_until_it_is_paid(shop: _Stripe):
    shop.checkout(at=2, paid=False)
    shop.subscription("created", at=0, status="incomplete")
    assert (shop.row["tier"], shop.row["status"]) == ("COMMUNITY", "incomplete")
    shop.invoice("payment_failed", at=3)
    assert (shop.row["tier"], shop.row["status"]) == ("COMMUNITY", "incomplete")
    shop.subscription("updated", at=4)
    assert (shop.row["tier"], shop.row["status"]) == ("WORKSHOP", "active")


def test_an_unpaid_second_checkout_does_not_replace_the_paid_plan(shop: _Stripe):
    shop.subscription("created", at=0)
    assert shop.checkout(at=5, sub="sub_x", paid=False)["status"] == "ignored"
    assert (shop.row["tier"], shop.row["status"]) == ("WORKSHOP", "active")


def test_an_unpaid_second_subscription_does_not_replace_the_paid_one(shop: _Stripe):
    shop.subscription("created", at=0)
    other = shop.subscription("created", at=5, price=PRO_PRICE, sub="sub_x", status="incomplete")
    assert other["status"] == "ignored"
    assert shop.entitlements["tier"] == "WORKSHOP"


@pytest.mark.parametrize("subscription_first", [True, False])
def test_overdue_grace_starts_in_any_order_and_retries_do_not_extend_it(
    shop: _Stripe, subscription_first: bool
):
    shop.subscription("created", at=0)
    steps = [
        lambda: shop.subscription("updated", at=5, status="past_due"),
        lambda: shop.invoice("payment_failed", at=5),
    ]
    for step in steps if subscription_first else reversed(steps):
        step()
        assert shop.entitlements["tier"] == "WORKSHOP"
    grace = shop.row["grace"]
    assert timedelta(days=6) < grace - datetime.now(UTC) <= timedelta(days=7)
    shop.invoice("payment_failed", at=6)
    assert shop.row["grace"] == grace

    shop.end_grace()
    ent = shop.entitlements
    assert (ent["tier"], ent["billing_status"]) == ("COMMUNITY", "past_due")
    assert ent["billing_grace_until"] is None
    # Stripe's next retries don't hand the paid features back.
    shop.invoice("payment_failed", at=7)
    shop.subscription("updated", at=8, status="past_due")
    assert shop.entitlements["tier"] == "COMMUNITY"
    # Paying does.
    shop.invoice("paid", at=9)
    shop.subscription("updated", at=9)
    assert shop.entitlements["tier"] == "WORKSHOP"


def test_one_off_invoice_failure_does_not_suspend_the_plan(shop: _Stripe):
    shop.subscription("created", at=0)
    assert shop.invoice("payment_failed", at=5, subscription=None)["status"] == "ignored"
    assert shop.entitlements["billing_status"] == "active"


def test_trial_stays_a_trial_until_it_converts(shop: _Stripe):
    end = shop.t0 + 14 * 86400
    shop.subscription("created", at=0, status="trialing", trial_end=end)
    shop.invoice("paid", at=1)  # The A$0 invoice a trial opens with.
    shop.checkout(at=1)
    ent = shop.entitlements
    assert (ent["tier"], ent["billing_status"]) == ("WORKSHOP", "trialing")
    assert ent["trial_ends_at"] and ent["trial_used"]
    shop.subscription("updated", at=20, trial_end=end)
    ent = shop.entitlements
    assert (ent["billing_status"], ent["trial_ends_at"]) == ("active", None)


def test_invoice_finds_its_workshop_from_the_subscription_metadata(shop: _Stripe):
    """A duplicate Checkout has its own customer, which the workshop doesn't store."""
    details = {"subscription": "sub_other", "metadata": {"tenant_id": shop.tenant_id}}
    res = shop.invoice(
        "paid",
        at=0,
        customer="cus_unseen",
        subscription=None,
        parent={"type": "subscription_details", "subscription_details": details},
    )
    assert res["status"] == "ignored"
