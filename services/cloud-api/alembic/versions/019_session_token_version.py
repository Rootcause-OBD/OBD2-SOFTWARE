"""Per-user session token version for logout / revoke-all.

``users.token_version`` is embedded in session JWTs as ``tv``. Bumping it
invalidates every outstanding bearer for that user (sign-out everywhere).

Revision ID: 019
Revises: 018
"""

from __future__ import annotations

from alembic import op

revision = "019"
down_revision = "018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS token_version")
