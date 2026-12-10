"""Session tokens on a separate key from the pinned device-trust key (ADR-C)."""

from __future__ import annotations

import base64
import json
import os
from unittest import mock

import pytest

from app.services import signing

EDGE_SEED = bytes(range(1, 33)).hex()
SESSION_SEED = bytes(range(41, 73)).hex()
TENANT = "5f0c7a52-3d0e-4a8e-9b1c-2a6f3d4e5b60"
USER = "0b9e8d7c-6a5b-4c3d-8e2f-1a0b9c8d7e6f"


def _env(**extra: str) -> mock._patch:
    env = {
        "CLOUD_SIGNING_PRIVATE_KEY_HEX": EDGE_SEED,
        "SESSION_SIGNING_PRIVATE_KEY_HEX": "",
        "SESSION_SIGNING_KID": "",
    }
    env.update(extra)
    return mock.patch.dict(os.environ, env)


def _kid(token: str) -> str:
    head = token.split(".")[0]
    return json.loads(base64.urlsafe_b64decode(head + "=" * (-len(head) % 4)))["kid"]


def test_without_a_session_key_sessions_use_the_edge_key_and_its_kid():
    with _env(), mock.patch.object(signing, "PINNED_KID", "edge-rotated"):
        token = signing.issue_session_jwt(TENANT, USER)["access_token"]
        assert _kid(token) == "edge-rotated"
        assert signing.verify_session_jwt(token)["user_id"] == USER
        assert [k["kid"] for k in signing.list_public_jwks()] == ["edge-rotated"]


def test_dedicated_session_key_signs_sessions_under_its_own_kid():
    with _env(SESSION_SIGNING_PRIVATE_KEY_HEX=SESSION_SEED, SESSION_SIGNING_KID="session-1"):
        token = signing.issue_session_jwt(TENANT, USER)["access_token"]
        assert _kid(token) == "session-1"
        assert signing.verify_session_jwt(token)["tenant_id"] == TENANT
        jwks = signing.list_public_jwks()
        assert [k["kid"] for k in jwks] == [signing.PINNED_KID, "session-1"]
        assert jwks[0]["x"] != jwks[1]["x"]


def test_edge_signed_token_is_not_a_session_once_the_key_is_split():
    with _env():
        old = signing.issue_session_jwt(TENANT, USER)["access_token"]
    with _env(SESSION_SIGNING_PRIVATE_KEY_HEX=SESSION_SEED, SESSION_SIGNING_KID="session-1"):
        with pytest.raises(signing.SigningKeyError):
            signing.verify_session_jwt(old)


@pytest.mark.parametrize("kid", ["", "  "])
def test_dedicated_session_key_without_a_kid_is_refused(kid: str):
    with _env(SESSION_SIGNING_PRIVATE_KEY_HEX=SESSION_SEED, SESSION_SIGNING_KID=kid):
        with pytest.raises(signing.SigningKeyError, match="SESSION_SIGNING_KID"):
            signing.issue_session_jwt(TENANT, USER)
        with pytest.raises(signing.SigningKeyError, match="SESSION_SIGNING_KID"):
            signing.list_public_jwks()


def test_dedicated_session_key_cannot_reuse_the_edge_kid():
    with _env(
        SESSION_SIGNING_PRIVATE_KEY_HEX=SESSION_SEED,
        SESSION_SIGNING_KID=signing.PINNED_KID,
    ):
        with pytest.raises(signing.SigningKeyError, match="differ"):
            signing.issue_session_jwt(TENANT, USER)


def test_session_token_without_a_kid_is_refused():
    with _env():
        token = signing.issue_session_jwt(TENANT, USER)["access_token"]
        _, payload, sig = token.split(".")
        header = base64.urlsafe_b64encode(b'{"alg":"EdDSA","typ":"JWT"}').rstrip(b"=").decode()
        with pytest.raises(signing.SigningKeyError, match="kid"):
            signing.verify_session_jwt(f"{header}.{payload}.{sig}")
