---
titulo: SaaS business side — Jarvis HQ connectors (read-only)
tags: [saas, stripe, xero, billing, connectors, jarvis, producto]
categoria: producto
creado: 2026-12-12
actualizado: 2026-12-12
estado: vigente
---

Jarvis HQ (Cloudflare) owns the **business/SaaS side** for RootCause — not local Jarvis Workspace terminals.

**Connect in HQ Settings → Connections / Integrations (test credentials only for Stripe):**
- **Stripe** — subscription status mix + active products sample (`sk_test_` / `rk_test_` only). Chat questions about billing, MRR, churn, SaaS, subscriptions auto-pull this.
- **Xero** — invoice sample for books (with Stripe for “money/revenue” questions).
- **HubSpot, GA4, Search Console, Google/Meta Ads** — CRM and growth.
- **Resend, Gmail, Calendar, Slack, Sentry, Linear, Neon, Cloudflare** — ops/engineering health.

**Playbooks:** `/saas-ops`, `/billing`, `/unit-economics`, `/subscription-qa`, `/workshop-funnel`, `/reconciliation`, `/gst-bas`.

**Hard limits:** read-only; never claim live MRR from test samples; never refund/charge/publish from chat. Product entitlement truth still lives in `services/cloud-api` billing + web tiers.

Related: [[cloud-api-rls-billing]] · [[jarvis-hq-cloudflare]] · [[rol-jarvis-rootcause]]
