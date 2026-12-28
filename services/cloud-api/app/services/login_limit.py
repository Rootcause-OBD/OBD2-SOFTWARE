"""Limits wrong passwords from one client address, across every account.

The per-account lockout (identity.py) stops many guesses at one account; this
stops one address trying a few passwords on each of many accounts. Counts are in
Postgres so every API process shares them.

Only failures count: a workshop's staff usually share one public address. As
with the lockout, an attempt is claimed before the password is checked, so
parallel requests can't slip past, and a successful sign-in gives its claim back.

The address is the connection's peer. Behind a load balancer that is the
balancer, unless uvicorn is told to trust its X-Forwarded-For header
(FORWARDED_ALLOW_IPS, see docs/dev/signing-and-auth.md). Private addresses are
therefore not limited: counting a balancer would lock everyone out together.
"""

from __future__ import annotations

import ipaddress
from datetime import UTC, datetime, timedelta

from sqlalchemy import text

from app.config import get_settings
from app.db.session import owner_engine

WINDOW = timedelta(minutes=15)


def client_network(host: str | None) -> str | None:
    """What to count for a client address; None if it doesn't identify a client."""
    try:
        ip = ipaddress.ip_address(host or "")
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if not ip.is_global:
        return None
    if ip.version == 6:
        # One customer gets at least a /64, so single addresses are free to rotate.
        return str(ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)


def claim(network: str, *, now: datetime | None = None) -> bool:
    """Count one attempt; False if this network has used up its window."""
    limit = get_settings().auth_ip_max_failures
    if limit <= 0:
        return True
    now = now or datetime.now(UTC)
    cutoff = now - WINDOW
    with owner_engine().begin() as conn:
        attempts = conn.execute(
            text(
                """
                INSERT INTO login_ip_attempts AS a (network, attempts, window_started_at)
                VALUES (:network, 1, :now)
                ON CONFLICT (network) DO UPDATE SET
                    attempts = CASE WHEN a.window_started_at <= :cutoff
                                    THEN 1 ELSE a.attempts + 1 END,
                    window_started_at = CASE WHEN a.window_started_at <= :cutoff
                                             THEN :now ELSE a.window_started_at END
                WHERE a.window_started_at <= :cutoff OR a.attempts < :limit
                RETURNING attempts
                """
            ),
            {"network": network, "now": now, "cutoff": cutoff, "limit": limit},
        ).scalar_one_or_none()
    if attempts == 1:
        _purge(cutoff)
    return attempts is not None


def release(network: str) -> None:
    """Give back a claim whose sign-in succeeded."""
    with owner_engine().begin() as conn:
        conn.execute(
            text(
                "UPDATE login_ip_attempts SET attempts = attempts - 1 "
                "WHERE network = :network AND attempts > 0"
            ),
            {"network": network},
        )


def _purge(cutoff: datetime) -> None:
    # Its own transaction, skipping locked rows, so it never waits on a sign-in.
    with owner_engine().begin() as conn:
        conn.execute(
            text(
                """
                DELETE FROM login_ip_attempts WHERE network IN (
                    SELECT network FROM login_ip_attempts WHERE window_started_at <= :cutoff
                    LIMIT 500 FOR UPDATE SKIP LOCKED
                )
                """
            ),
            {"cutoff": cutoff},
        )
