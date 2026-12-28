"""Failed password sign-ins per client address (see app/services/login_limit.py).

Owner-only, like oidc_login_states: sign-in happens before a tenant is known.
Rows are deleted once their window has passed, so addresses aren't kept.

Revision ID: 017
Revises: 016
"""

from __future__ import annotations

from alembic import op

revision = "017"
down_revision = "016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE login_ip_attempts (
            network text PRIMARY KEY,
            attempts integer NOT NULL,
            window_started_at timestamptz NOT NULL
        )
        """
    )
    op.execute("CREATE INDEX login_ip_attempts_window ON login_ip_attempts (window_started_at)")
    op.execute("ALTER TABLE login_ip_attempts ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE login_ip_attempts FORCE ROW LEVEL SECURITY")
    op.execute("REVOKE ALL ON login_ip_attempts FROM PUBLIC")


def downgrade() -> None:
    op.execute("DROP TABLE login_ip_attempts")
