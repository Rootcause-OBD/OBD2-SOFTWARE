---
titulo: SaaS business side — Jarvis HQ connectors (read-only)
tags: [saas, stripe, xero, billing, connectors, jarvis, producto]
categoria: producto
creado: 2026-12-12
actualizado: 2026-12-13
estado: vigente
---

Jarvis HQ (Cloudflare) owns the **business/SaaS side** for RootCause — not local Jarvis Workspace terminals.

**Connect in HQ Settings → Connections / Integrations (test credentials only for Stripe):**
- Cards show **Connected** or **Disconnected** only; Check/Review stay off until verified.
- **Stripe** — subscription status mix + active products sample (`sk_test_` / `rk_test_` only). Chat questions about billing, MRR, churn, SaaS, subscriptions auto-pull this. Live product `STRIPE_SECRET_KEY` is not used.
- **Xero** — invoice sample for books (with Stripe for “money/revenue” questions). Short-lived OAuth — re-paste when Check fails.
- **HubSpot, GA4, Search Console, Google/Meta Ads** — CRM and growth.
- **Resend, Gmail, Calendar, Slack, Sentry, Linear, Neon, Cloudflare, n8n (status only), Brave Search** — ops/engineering health.

**Business pulse (opt-in):** Settings → Execution → enable connector pulse. Cron samples up to 5 already-connected read-only providers ~every 6 hours; writes a bounded memory. Manual: Connections → Run pulse now / `POST /api/connections/pulse`. Status: `GET /api/connections/status`.

**Playbooks:** `/saas-ops`, `/billing`, `/unit-economics`, `/subscription-qa`, `/workshop-funnel`, `/reconciliation`, `/gst-bas`, `/tool-health`, `/daily-brief`.

**Hard limits:** read-only; never claim live MRR from test samples; never refund/charge/publish/trigger n8n from chat. No automatic OAuth renewal. Product entitlement truth still lives in `services/cloud-api` billing + web tiers.

Related: [[cloud-api-rls-billing]] · [[jarvis-hq-cloudflare]] · [[rol-jarvis-rootcause]]
