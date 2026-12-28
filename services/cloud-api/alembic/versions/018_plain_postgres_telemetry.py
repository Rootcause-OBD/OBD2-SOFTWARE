"""Telemetry on plain Postgres: monthly partitions with row-level security.

Amazon RDS doesn't offer TimescaleDB (ADR-001 in docs/architecture.md), so the
``telemetry_samples`` hypertable and its tenant-filtered view become one ordinary
partitioned table, ``telemetry``, isolated by the same RLS policy as every other
tenant table.

- One partition per UTC month. ``telemetry_default`` catches any other time (the
  client supplies it), so an insert never fails for want of a partition.
- ``ensure_telemetry_partitions`` creates the coming months, and
  ``prune_telemetry_by_tier`` applies each plan's retention. TimescaleDB used to
  run the clean-up itself; now ``python -m app.cli compliance-daily`` calls both.
- Partitions have RLS on with no policy, and the app role has no grant on them, so
  the parent table is the only way in.
- ``owner_all``: the RDS master user has neither superuser nor BYPASSRLS, so FORCE
  ROW LEVEL SECURITY would hide every row from the owner connection. A policy
  limited to the owner role gives it back that access; ``diag_app`` is unaffected.
  A new table with forced RLS needs the same policy (tests/test_rls.py checks).

Works from a database that still has the hypertable (rows are copied, then the
extension is dropped) and from one that never had TimescaleDB.

Revision ID: 018
Revises: 017
"""

from __future__ import annotations

from alembic import op

revision = "018"
down_revision = "017"
branch_labels = None
depends_on = None

APP_ROLE = "diag_app"
COLUMNS = "time, tenant_id, session_id, pid, name, value, unit"


def upgrade() -> None:
    # The hypertable's jobs, when this database was made with TimescaleDB.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_extension WHERE extname = 'timescaledb') THEN
                EXECUTE 'SELECT delete_job(job_id) FROM timescaledb_information.jobs
                         WHERE proc_name = ''prune_telemetry_by_tier''';
            END IF;
        END
        $$
        """
    )
    op.execute("DROP PROCEDURE prune_telemetry_by_tier(integer, jsonb)")
    op.execute("DROP VIEW telemetry")

    op.execute(
        """
        CREATE TABLE telemetry (
            time timestamptz NOT NULL,
            tenant_id uuid NOT NULL,
            session_id uuid NOT NULL,
            pid smallint NOT NULL,
            name text NOT NULL,
            value double precision NOT NULL,
            unit text NOT NULL DEFAULT ''
        ) PARTITION BY RANGE (time);
        CREATE INDEX telemetry_session ON telemetry (tenant_id, session_id, time DESC);

        ALTER TABLE telemetry ENABLE ROW LEVEL SECURITY;
        ALTER TABLE telemetry FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON telemetry
            USING (tenant_id = app_current_tenant())
            WITH CHECK (tenant_id = app_current_tenant());

        CREATE TABLE telemetry_default PARTITION OF telemetry DEFAULT;
        ALTER TABLE telemetry_default ENABLE ROW LEVEL SECURITY;
        """
    )

    # Every table with forced RLS, including the new one.
    op.execute(
        """
        DO $$
        DECLARE t regclass;
        BEGIN
            FOR t IN SELECT oid FROM pg_class
                     WHERE relnamespace = 'public'::regnamespace AND relforcerowsecurity
            LOOP
                EXECUTE format('CREATE POLICY owner_all ON %s TO %I USING (true) WITH CHECK (true)',
                               t, current_user);
            END LOOP;
        END
        $$
        """
    )

    op.execute(
        """
        CREATE FUNCTION ensure_telemetry_partition(at_time timestamptz) RETURNS boolean
        LANGUAGE plpgsql SET lock_timeout = '10s' AS $$
        DECLARE
            m timestamp := date_trunc('month', at_time AT TIME ZONE 'UTC');
            lo timestamptz := m AT TIME ZONE 'UTC';
            hi timestamptz := (m + interval '1 month') AT TIME ZONE 'UTC';
            part text := 'telemetry_' || to_char(m, '"y"YYYY"m"MM');
        BEGIN
            IF to_regclass('public.' || part) IS NOT NULL THEN
                RETURN false;
            END IF;
            -- Reads go on; inserts wait, so none can reach the default partition
            -- between moving its rows and attaching the new one.
            LOCK TABLE ONLY telemetry IN SHARE ROW EXCLUSIVE MODE;
            -- Another run may have created it while this one waited for the lock.
            IF to_regclass('public.' || part) IS NOT NULL THEN
                RETURN false;
            END IF;
            EXECUTE format('CREATE TABLE %I (LIKE telemetry INCLUDING DEFAULTS INCLUDING INDEXES)',
                           part);
            EXECUTE format(
                'WITH moved AS (DELETE FROM telemetry_default WHERE time >= $1 AND time < $2 '
                'RETURNING *) INSERT INTO %I SELECT * FROM moved', part) USING lo, hi;
            EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', part);
            EXECUTE format('ALTER TABLE telemetry ATTACH PARTITION %I FOR VALUES FROM (%L) TO (%L)',
                           part, lo, hi);
            RETURN true;
        END
        $$;

        CREATE FUNCTION ensure_telemetry_partitions(months_ahead integer DEFAULT 3)
        RETURNS integer LANGUAGE sql AS $$
            SELECT count(*) FILTER (WHERE ensure_telemetry_partition(
                (date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))
                    AT TIME ZONE 'UTC'))::integer
            FROM generate_series(0, months_ahead) AS i
        $$;

        -- Drops whole months that no plan keeps, then deletes by each tenant's plan.
        -- Returns the partitions dropped and the rows deleted.
        CREATE FUNCTION prune_telemetry_by_tier(OUT dropped integer, OUT deleted bigint)
        LANGUAGE plpgsql SET lock_timeout = '10s' AS $$
        DECLARE
            part name;
            longest integer := (SELECT max(telemetry_days) FROM tier_retention);
            shortest integer := (SELECT min(telemetry_days) FROM tier_retention);
        BEGIN
            dropped := 0;
            FOR part IN
                SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
                WHERE i.inhparent = 'public.telemetry'::regclass
                  AND c.relname ~ '^telemetry_y[0-9]{4}m[0-9]{2}$'
                  AND (to_date(substr(c.relname, 12), 'YYYY"m"MM') + interval '1 month')
                          AT TIME ZONE 'UTC' <= now() - make_interval(days => longest)
            LOOP
                EXECUTE format('DROP TABLE %I', part);
                dropped := dropped + 1;
            END LOOP;
            DELETE FROM telemetry s
            USING tenants t
            JOIN tier_retention r ON r.tier = t.subscription_tier
            WHERE s.tenant_id = t.id
              AND s.time < now() - make_interval(days => shortest)
              AND s.time < now() - make_interval(days => r.telemetry_days);
            GET DIAGNOSTICS deleted = ROW_COUNT;
        END
        $$;

        REVOKE EXECUTE ON FUNCTION ensure_telemetry_partition(timestamptz) FROM PUBLIC;
        REVOKE EXECUTE ON FUNCTION ensure_telemetry_partitions(integer) FROM PUBLIC;
        REVOKE EXECUTE ON FUNCTION prune_telemetry_by_tier() FROM PUBLIC;
        """
    )

    # A partition for each month already recorded (within reason: a wrong clock
    # can date a row anywhere, and those stay in the default partition).
    op.execute(
        """
        SELECT ensure_telemetry_partition(m AT TIME ZONE 'UTC') FROM (
            SELECT DISTINCT date_trunc('month', time AT TIME ZONE 'UTC') AS m
            FROM telemetry_samples
            WHERE time BETWEEN now() - interval '3 years' AND now()
        ) months
        """
    )
    op.execute("SELECT ensure_telemetry_partitions()")
    op.execute(f"INSERT INTO telemetry ({COLUMNS}) SELECT {COLUMNS} FROM telemetry_samples")
    op.execute("DROP TABLE telemetry_samples")
    op.execute("DROP EXTENSION IF EXISTS timescaledb")
    op.execute(f"GRANT SELECT, INSERT ON telemetry TO {APP_ROLE}")


def downgrade() -> None:
    """Back to 001's shape: one plain table behind a tenant-filtered view."""
    op.execute("DROP FUNCTION prune_telemetry_by_tier()")
    op.execute("DROP FUNCTION ensure_telemetry_partitions(integer)")
    op.execute("DROP FUNCTION ensure_telemetry_partition(timestamptz)")
    op.execute(
        """
        CREATE TABLE telemetry_samples (
            time timestamptz NOT NULL,
            tenant_id uuid NOT NULL,
            session_id uuid NOT NULL,
            pid smallint NOT NULL,
            name text NOT NULL,
            value double precision NOT NULL,
            unit text NOT NULL DEFAULT ''
        );
        """
    )
    op.execute(f"INSERT INTO telemetry_samples ({COLUMNS}) SELECT {COLUMNS} FROM telemetry")
    op.execute("DROP TABLE telemetry")
    op.execute(
        f"""
        CREATE INDEX telemetry_samples_session
            ON telemetry_samples (tenant_id, session_id, time DESC);
        CREATE VIEW telemetry WITH (security_barrier = true) AS
            SELECT {COLUMNS} FROM telemetry_samples WHERE tenant_id = app_current_tenant()
        WITH CASCADED CHECK OPTION;
        GRANT SELECT, INSERT ON telemetry TO {APP_ROLE};

        CREATE PROCEDURE prune_telemetry_by_tier(
            job_id integer DEFAULT NULL, config jsonb DEFAULT NULL)
        LANGUAGE plpgsql AS $$
        BEGIN
            DELETE FROM telemetry_samples s
            USING tenants t
            JOIN tier_retention r ON r.tier = t.subscription_tier
            WHERE s.tenant_id = t.id
              AND s.time < now() - make_interval(days => r.telemetry_days);
        END
        $$;

        DO $$
        DECLARE t regclass;
        BEGIN
            FOR t IN SELECT polrelid FROM pg_policy WHERE polname = 'owner_all' LOOP
                EXECUTE format('DROP POLICY owner_all ON %s', t);
            END LOOP;
        END
        $$;
        """
    )
