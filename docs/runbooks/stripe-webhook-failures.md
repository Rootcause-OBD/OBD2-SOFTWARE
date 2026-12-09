# Stripe webhook failures

Alerts: **StripeWebhookSignatureFailures** (page), **StripeWebhookNotApplied** (ticket).
Metric: `obd2_stripe_webhook_failures_total{reason}`.

## What it means

| `reason` | Meaning |
| --- | --- |
| `bad_signature`, `bad_payload` | The `stripe-signature` header didn't verify against `STRIPE_WEBHOOK_SECRET`, or the body isn't a Stripe event. The request is refused with 400 and nothing changes. |
| `tenant_lookup`, `unknown_customer` | The event verified but its customer or subscription isn't linked to a workshop. The API returns 5xx so Stripe retries. |
| `apply` | The event verified and matched a workshop but couldn't be applied. 5xx, so Stripe retries. |

## Signature failures (page)

1. Check whether the secret was rotated recently: Stripe Dashboard → Developers → Webhooks → the endpoint → **Signing secret**. If it was, set the new value as `STRIPE_WEBHOOK_SECRET` and restart the API.
2. If the secret is right, the traffic is forged or misrouted. Look up the request IDs in the access log (`route="/api/v1/billing/webhook"`, `status=400`) and the source IPs at the load balancer. Stripe's documented webhook IPs are on its site; block anything else at the edge.
3. Forged events never change a plan: verification happens before anything is read. No customer action is needed.

## Events not applied (ticket)

1. Find the event ID in the API logs (`Stripe event <id> apply failed`) and open it in the Stripe Dashboard.
2. `unknown_customer`: the customer was created outside Checkout. Link it to the workshop, or ignore if it's a test customer.
3. `apply`: read the exception in the log line with the same `request_id`. Fix, then use **Resend** on the event in the Dashboard. Event IDs are idempotent, so resending is safe.
4. Stripe retries for up to 3 days. A plan stays as it was until the event applies.

## New workshop checkout: release verification in Stripe sandbox

Use a separate staging deployment/database and Stripe sandbox. Do not point
this check at live keys, live prices, production webhooks, or real customers.
Use the plan being offered to the pilot; leave the IMMO add-on out of the test.

1. Create a fresh workshop owner with no Stripe Customer. Start monthly
   subscription Checkout. Confirm the displayed AUD price/interval, use Stripe's
   test card to complete it, and check the return page reports accurate status.
2. Verify the signed Checkout/subscription events were delivered and matched
   only that workshop. Confirm the active tier in the web app and backend,
   and check one feature the plan should unlock. Resend an event and verify no
   duplicate effect or access for a different workshop.
3. Check cancellation/back out before payment does not grant paid features.
   In the sandbox, verify a renewal and an ended subscription through the
   normal portal/event flow. Confirm an already-active subscription cannot
   start a second Checkout; an ended one reuses the existing Stripe Customer.
4. Record the environment, app revision, plan, sandbox event IDs and result
   for each step. No card data, credentials or customer-identifying data.

The synthetic tests verify the request contract and webhook fixtures.
They do not certify Stripe sandbox or live billing configuration.
