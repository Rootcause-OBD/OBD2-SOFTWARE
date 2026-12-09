"""Subscription Checkout request contract, without Stripe credentials or Postgres."""

from contextlib import contextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
import stripe
from fastapi import HTTPException

from app.api.deps import Principal
from app.api.v1 import billing
from app.config import get_settings
from app.db.models import MembershipRole, SubscriptionTier


@pytest.fixture
def checkout(monkeypatch: pytest.MonkeyPatch):
    tenant_id = uuid4()
    owner = Principal(
        tenant_id, uuid4(), SubscriptionTier.COMMUNITY, False, "Fixture", MembershipRole.OWNER
    )
    tenant = SimpleNamespace(
        stripe_customer_id=None,
        stripe_subscription_id=None,
        stripe_subscription_status="none",
        subscription_tier=SubscriptionTier.COMMUNITY,
        trial_used=False,
    )
    captured = []

    @contextmanager
    def scoped_session(request_tenant_id):
        assert request_tenant_id == tenant_id

        def get(model, row_id):
            assert model is billing.Tenant
            assert row_id == tenant_id
            return tenant

        yield SimpleNamespace(get=get)

    def provider(**params):
        # Stripe only accepts this field for payment/setup mode. Keeping the
        # contract assertion in the fake makes a bad request fail this test.
        assert params["mode"] == "subscription"
        assert "customer_creation" not in params
        captured.append(params)
        return SimpleNamespace(id="cs_test_fixture", url="https://checkout.stripe.test/fixture")

    monkeypatch.setattr(billing, "tenant_session", scoped_session)
    monkeypatch.setattr(stripe.checkout.Session, "create", provider)
    monkeypatch.setattr(stripe, "api_key", None)
    get_settings.cache_clear()
    try:
        yield owner, tenant, captured
    finally:
        get_settings.cache_clear()


@pytest.mark.parametrize("trial", [False, True])
def test_new_buyer_lets_subscription_checkout_create_the_customer(checkout, trial):
    owner, _, captured = checkout
    request = billing.CheckoutRequest(
        tier=SubscriptionTier.WORKSHOP, interval="month", start_trial=trial
    )
    assert (
        billing.create_checkout_session(request, owner)["checkout_session_id"] == "cs_test_fixture"
    )
    (params,) = captured
    assert "customer" not in params
    expected = {"tenant_id": str(owner.tenant_id)}
    assert params["client_reference_id"] == str(owner.tenant_id)
    assert params["metadata"] == expected
    assert params["subscription_data"]["metadata"] == expected
    assert len(params["line_items"]) == 1
    assert params["line_items"][0]["price"] == "price_test_workshop_month"
    assert params["payment_method_collection"] == "always"
    assert params["subscription_data"].get("trial_period_days") == (14 if trial else None)


def test_ended_subscription_reuses_the_existing_stripe_customer(checkout):
    owner, tenant, captured = checkout
    tenant.stripe_customer_id = "cus_fixture"
    tenant.stripe_subscription_id = "sub_ended"
    tenant.stripe_subscription_status = "canceled"
    billing.create_checkout_session(
        billing.CheckoutRequest(tier=SubscriptionTier.PRO, interval="year"), owner
    )
    (params,) = captured
    assert params["customer"] == "cus_fixture"
    assert params["line_items"] == [{"price": "price_test_pro_year", "quantity": 1}]


def test_active_subscription_does_not_start_another_checkout(checkout):
    owner, tenant, captured = checkout
    tenant.stripe_customer_id = "cus_fixture"
    tenant.stripe_subscription_id = "sub_active"
    tenant.stripe_subscription_status = "active"
    with pytest.raises(HTTPException, match="already has a subscription") as exc:
        billing.create_checkout_session(
            billing.CheckoutRequest(tier=SubscriptionTier.WORKSHOP, interval="month"), owner
        )
    assert exc.value.status_code == 409
    assert captured == []
