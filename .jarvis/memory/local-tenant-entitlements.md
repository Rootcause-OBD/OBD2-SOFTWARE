---
titulo: Grant local Fleet/IMMO/AASRA without AUTH_ALLOW_DEV_LOGIN
tags: [entitlements, fleet, immo, aasra, postgres, local-dev]
categoria: cuentas
resumen: Dev-grant HTTP is 404 when AUTH_ALLOW_DEV_LOGIN=false; UPDATE tenants in local Postgres instead.
creado: 2026-12-13
actualizado: 2026-12-13
autor: grok
estado: vigente
---

`POST /api/v1/auth/dev-grant-plan` and `dev-mark-aasra` 404 unless `AUTH_ALLOW_DEV_LOGIN=true`. Keep that flag off.

Local workshop **<your workshop>** (`<owner email>`) is tenant `<tenant id>`. Full local unlock:

```sql
UPDATE tenants SET
  subscription_tier = 'FLEET',
  immo_entitled = true,
  aasra_verified = true,
  aasra_verified_until = now() + interval '365 days',
  stripe_subscription_status = 'active',
  billing_grace_until = NULL,
  lease_version = COALESCE(lease_version, 0) + 1
WHERE id = '<tenant id>';
```

Connect as owner: `docker exec obd2-diag-postgres-1 psql -U diag -d diag`. Session JWT does not embed the plan; `/auth/me` reads the row. User must refresh http://127.0.0.1:5080 and **sync diagnostic lease** so the daemon picks up `UDS_ACTIVE` / `J2534` / `IMMO_PROGRAM`.
