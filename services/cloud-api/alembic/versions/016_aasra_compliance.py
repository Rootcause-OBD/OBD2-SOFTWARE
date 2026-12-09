"""AASRA / MVIS compliance: the individual's accreditation, owner declarations, retention.

See docs/compliance/aasra.md for the sources behind each change.

- accreditation_requests / technician_credentials: the technician's name as it
  appears on their AASRA account, their relationship to the workshop (scheme
  rules s 7(1)(a), 9(2)(b)), the expiry of their AASRA Vehicle Security
  Professional (VSP) membership, and when they agreed to the privacy collection
  notice. An approval can't outlast the VSP membership.
- One AASRA member ID belongs to one person: an exclusion constraint stops two
  different users holding approved technician accreditation under the same ID
  (the same person may still be accredited in more than one workshop).
- accreditation_evidence.purged_at: evidence files are deleted once they are no
  longer needed; the metadata (name, size, SHA-256) stays as the record.
- owner_authorisations: the owner declaration behind each key-programming job
  (CCA s 57DB(3)(a) asks repairers to declare the owner authorised the work, with
  the VIN): who authorised it, how ownership was evidenced, the declaration text
  the technician agreed to, the accreditation it was made under, and a five-year
  retention date. Older rows predate the declaration and keep NULLs.
- immo_audit: new events ``owner_authorised`` and ``suspended`` (a session
  stopped because accreditation lapsed, was revoked or the technician left).

All touched tables keep ENABLE + FORCE RLS from migrations 003 and 009.

Revision ID: 016
Revises: 015
"""

from __future__ import annotations

from alembic import op

revision = "016"
down_revision = "015"
branch_labels = None
depends_on = None

APP_ROLE = "diag_app"

OLD_EVENTS = (
    "'requested', 'issued', 'allowed', 'refused', "
    "'response', 'aborted', 'completed', 'token_fetched'"
)
NEW_EVENTS = OLD_EVENTS + ", 'owner_authorised', 'suspended'"


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.execute(
        """
        ALTER TABLE accreditation_requests
            ADD COLUMN legal_name text
                CHECK (legal_name IS NULL OR length(btrim(legal_name)) BETWEEN 2 AND 120),
            ADD COLUMN relationship text
                CHECK (relationship IS NULL
                       OR relationship IN ('EMPLOYEE', 'CONTRACTOR', 'OWNER_OPERATOR')),
            ADD COLUMN aasra_vsp_expires_on date,
            ADD COLUMN privacy_consent_at timestamptz;

        ALTER TABLE technician_credentials
            ADD COLUMN legal_name text,
            ADD COLUMN relationship text
                CHECK (relationship IS NULL
                       OR relationship IN ('EMPLOYEE', 'CONTRACTOR', 'OWNER_OPERATOR')),
            ADD COLUMN aasra_vsp_expires_on date,
            ADD COLUMN approved_request_id uuid;

        ALTER TABLE accreditation_evidence ADD COLUMN purged_at timestamptz;
        """
    )
    # Member IDs are compared case- and space-insensitively from now on.
    op.execute(
        """
        UPDATE accreditation_requests
           SET aasra_member_id = upper(regexp_replace(aasra_member_id, '\\s+', '', 'g'));
        UPDATE technician_credentials
           SET aasra_member_id = upper(regexp_replace(aasra_member_id, '\\s+', '', 'g'));
        """
    )
    # If two different people hold an approval under one member ID (only seen
    # with dev auto-approve), keep the newest and revoke the rest, with an audit
    # event. This removes access; it never grants it.
    op.execute(
        """
        WITH approved AS (
            SELECT id, tenant_id, user_id, aasra_member_id,
                   row_number() OVER (
                       PARTITION BY aasra_member_id
                       ORDER BY reviewed_at DESC NULLS LAST, submitted_at DESC
                   ) AS rn
              FROM accreditation_requests
             WHERE kind = 'TECHNICIAN' AND status = 'APPROVED'
        ), losers AS (
            SELECT r.id
              FROM approved r
              JOIN approved w
                ON w.rn = 1 AND w.aasra_member_id = r.aasra_member_id AND w.user_id <> r.user_id
        ), revoked AS (
            UPDATE accreditation_requests a
               SET status = 'REVOKED', reviewed_at = now(),
                   decision_reason = 'Revoked by migration 016: this AASRA member ID is '
                                     'approved for another user'
              FROM losers l
             WHERE a.id = l.id
         RETURNING a.id, a.tenant_id, a.user_id
        ), creds AS (
            UPDATE technician_credentials c
               SET vsp_status = 'revoked', accredited_until = NULL, updated_at = now()
              FROM revoked v
             WHERE c.tenant_id = v.tenant_id AND c.user_id = v.user_id
         RETURNING c.user_id
        )
        INSERT INTO accreditation_events (request_id, tenant_id, event, detail)
        SELECT id, tenant_id, 'revoked',
               '{"reason": "migration 016: AASRA member ID approved for another user"}'::jsonb
          FROM revoked
        """
    )
    op.execute(
        """
        ALTER TABLE accreditation_requests
            ADD CONSTRAINT ex_accreditation_member_one_person
            EXCLUDE USING gist (aasra_member_id WITH =, user_id WITH <>)
            WHERE (status = 'APPROVED' AND kind = 'TECHNICIAN')
        """
    )

    op.execute(
        """
        ALTER TABLE owner_authorisations
            ADD COLUMN owner_name text
                CHECK (owner_name IS NULL OR length(btrim(owner_name)) BETWEEN 2 AND 120),
            ADD COLUMN owner_contact text
                CHECK (owner_contact IS NULL OR length(owner_contact) <= 120),
            ADD COLUMN authorised_by text
                CHECK (authorised_by IS NULL OR authorised_by IN ('OWNER', 'AUTHORISED_AGENT')),
            ADD COLUMN ownership_proof text
                CHECK (ownership_proof IS NULL OR ownership_proof IN (
                    'REGISTRATION_CERTIFICATE', 'PURCHASE_DOCUMENT',
                    'FINANCE_OR_LEASE_DOCUMENT', 'FLEET_RECORD', 'OTHER')),
            ADD COLUMN ownership_proof_note text
                CHECK (ownership_proof_note IS NULL OR length(ownership_proof_note) <= 200),
            ADD COLUMN photo_id_sighted boolean,
            ADD COLUMN declaration_version text,
            ADD COLUMN declaration_text text,
            ADD COLUMN accreditation_request_id uuid,
            ADD COLUMN retain_until timestamptz NOT NULL DEFAULT (now() + interval '5 years'),
            ADD CONSTRAINT owner_authorisations_declaration_complete CHECK (
                declaration_version IS NULL OR (
                    owner_name IS NOT NULL
                    AND authorised_by IS NOT NULL
                    AND ownership_proof IS NOT NULL
                    AND photo_id_sighted IS TRUE
                    AND declaration_text IS NOT NULL
                    AND (ownership_proof <> 'OTHER' OR ownership_proof_note IS NOT NULL)
                )
            );
        UPDATE owner_authorisations SET retain_until = declared_at + interval '5 years';
        """
    )

    op.execute("ALTER TABLE immo_audit DROP CONSTRAINT IF EXISTS immo_audit_event_check")
    op.execute(
        f"ALTER TABLE immo_audit ADD CONSTRAINT immo_audit_event_check "
        f"CHECK (event IN ({NEW_EVENTS}))"
    )
    op.execute("CREATE INDEX IF NOT EXISTS immo_audit_retain ON immo_audit (retain_until)")
    op.execute(
        "COMMENT ON TABLE owner_authorisations IS "
        "'Owner declarations for key programming, kept 5 years (retain_until). "
        "VIN stored only as an HMAC.'"
    )
    # The app role marks its own sessions suspended when it removes a member.
    op.execute(
        f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
                GRANT SELECT, INSERT, UPDATE ON owner_authorisations TO {APP_ROLE};
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM immo_audit WHERE event IN ('owner_authorised', 'suspended')")
    op.execute("ALTER TABLE immo_audit DROP CONSTRAINT IF EXISTS immo_audit_event_check")
    op.execute(
        f"ALTER TABLE immo_audit ADD CONSTRAINT immo_audit_event_check "
        f"CHECK (event IN ({OLD_EVENTS}))"
    )
    op.execute("DROP INDEX IF EXISTS immo_audit_retain")
    op.execute(
        """
        ALTER TABLE owner_authorisations
            DROP CONSTRAINT IF EXISTS owner_authorisations_declaration_complete,
            DROP COLUMN IF EXISTS owner_name,
            DROP COLUMN IF EXISTS owner_contact,
            DROP COLUMN IF EXISTS authorised_by,
            DROP COLUMN IF EXISTS ownership_proof,
            DROP COLUMN IF EXISTS ownership_proof_note,
            DROP COLUMN IF EXISTS photo_id_sighted,
            DROP COLUMN IF EXISTS declaration_version,
            DROP COLUMN IF EXISTS declaration_text,
            DROP COLUMN IF EXISTS accreditation_request_id,
            DROP COLUMN IF EXISTS retain_until;
        ALTER TABLE accreditation_requests
            DROP CONSTRAINT IF EXISTS ex_accreditation_member_one_person,
            DROP COLUMN IF EXISTS legal_name,
            DROP COLUMN IF EXISTS relationship,
            DROP COLUMN IF EXISTS aasra_vsp_expires_on,
            DROP COLUMN IF EXISTS privacy_consent_at;
        ALTER TABLE technician_credentials
            DROP COLUMN IF EXISTS legal_name,
            DROP COLUMN IF EXISTS relationship,
            DROP COLUMN IF EXISTS aasra_vsp_expires_on,
            DROP COLUMN IF EXISTS approved_request_id;
        ALTER TABLE accreditation_evidence DROP COLUMN IF EXISTS purged_at;
        """
    )
