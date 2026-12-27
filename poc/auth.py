"""Anonymous signed workspace capability tokens (zero-account isolation).

Security model:
  - Issues opaque HMAC-SHA256-signed tokens bound to a CSPRNG 128-bit workspace ID.
  - Prevents visitors from impersonating, querying, or overwriting another visitor's
    workspace cache on the backend by guessing or modifying `workspace_id`.
  - Signing secret is read from `WORKSPACE_TOKEN_SECRET` (minimum 32 chars after trimming).
    In Vercel production (`VERCEL=1`), a missing or short secret fails closed with HTTP 503
    (`WORKSPACE_AUTH_NOT_CONFIGURED`). Outside production, a CSPRNG ephemeral per-process
    secret is used for local development only.
  - Because token issuance is anonymous (no login/signup), this mechanism enforces
    workspace isolation — NOT global anti-bot identity.
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from typing import Optional

from poc.config import WORKSPACE_TOKEN_TTL_SECONDS

_EPHEMERAL_SECRET = secrets.token_hex(32)
_TOKEN_HEADER_VERSION = 1
MIN_WORKSPACE_TOKEN_SECRET_LENGTH = 32


class WorkspaceAuthError(Exception):
    """Structured workspace capability token error."""

    def __init__(self, message: str, *, status_code: int = 401, code: str = "WORKSPACE_TOKEN_INVALID") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


@dataclass(frozen=True)
class VerifiedWorkspace:
    workspace_id: str
    issued_at: int
    expires_at: int


def is_workspace_token_required() -> bool:
    raw = os.getenv("WORKSPACE_TOKEN_REQUIRED", "true").strip().lower()
    return raw not in ("0", "false", "no", "off")


def _is_production_runtime() -> bool:
    """True when running on Vercel production (e.g. VERCEL=1)."""
    return os.getenv("VERCEL", "").strip().lower() in ("1", "true", "yes")


def _get_validated_configured_secret() -> Optional[str]:
    """Return trimmed WORKSPACE_TOKEN_SECRET when it meets the >=32-char requirement."""
    configured = os.getenv("WORKSPACE_TOKEN_SECRET", "").strip()
    if len(configured) >= MIN_WORKSPACE_TOKEN_SECRET_LENGTH:
        return configured
    return None


def uses_ephemeral_secret() -> bool:
    """True when no valid >=32-char WORKSPACE_TOKEN_SECRET is configured."""
    return _get_validated_configured_secret() is None


def _get_signing_secret() -> bytes:
    configured = _get_validated_configured_secret()
    if configured is not None:
        return configured.encode("utf-8")
    if _is_production_runtime():
        raise WorkspaceAuthError(
            "Workspace authentication is not configured for production.",
            status_code=503,
            code="WORKSPACE_AUTH_NOT_CONFIGURED",
        )
    return _EPHEMERAL_SECRET.encode("utf-8")


def _get_token_ttl_seconds() -> int:
    raw = os.getenv("WORKSPACE_TOKEN_TTL_SECONDS", "").strip()
    try:
        ttl = int(raw) if raw else WORKSPACE_TOKEN_TTL_SECONDS
    except ValueError:
        ttl = WORKSPACE_TOKEN_TTL_SECONDS
    return max(60, ttl)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _sign(encoded_payload: str) -> str:
    digest = hmac.new(
        _get_signing_secret(),
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return _b64url_encode(digest)


def issue_workspace_token(now_epoch: Optional[int] = None) -> tuple[str, VerifiedWorkspace]:
    """Mint a new unpredictable anonymous workspace ID and signed capability token."""
    _get_signing_secret()
    now = int(time.time()) if now_epoch is None else int(now_epoch)
    ttl = _get_token_ttl_seconds()
    wid = f"ws_{secrets.token_hex(16)}"
    exp = now + ttl
    payload = {
        "v": _TOKEN_HEADER_VERSION,
        "wid": wid,
        "iat": now,
        "exp": exp,
    }
    encoded = _b64url_encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signature = _sign(encoded)
    token = f"{encoded}.{signature}"
    return token, VerifiedWorkspace(workspace_id=wid, issued_at=now, expires_at=exp)


def verify_workspace_token(
    token: Optional[str],
    now_epoch: Optional[int] = None,
) -> VerifiedWorkspace:
    """Validate signature, structure, and expiry of an anonymous workspace token."""
    _get_signing_secret()
    if not token or not isinstance(token, str) or not token.strip():
        raise WorkspaceAuthError(
            "Missing workspace session token. Refresh the page to start an anonymous session.",
            status_code=401,
            code="WORKSPACE_TOKEN_MISSING",
        )

    parts = token.strip().split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise WorkspaceAuthError(
            "Invalid workspace session token format.",
            status_code=401,
            code="WORKSPACE_TOKEN_INVALID",
        )

    encoded_payload, provided_sig = parts
    expected_sig = _sign(encoded_payload)
    if not hmac.compare_digest(provided_sig, expected_sig):
        raise WorkspaceAuthError(
            "Workspace session token signature is invalid.",
            status_code=401,
            code="WORKSPACE_TOKEN_INVALID",
        )

    try:
        raw_json = _b64url_decode(encoded_payload)
        payload = json.loads(raw_json.decode("utf-8"))
    except Exception as exc:
        raise WorkspaceAuthError(
            "Workspace session token payload is malformed.",
            status_code=401,
            code="WORKSPACE_TOKEN_INVALID",
        ) from exc

    if not isinstance(payload, dict):
        raise WorkspaceAuthError(
            "Workspace session token payload is invalid.",
            status_code=401,
            code="WORKSPACE_TOKEN_INVALID",
        )

    wid = payload.get("wid")
    iat = payload.get("iat")
    exp = payload.get("exp")
    if (
        payload.get("v") != _TOKEN_HEADER_VERSION
        or not isinstance(wid, str)
        or not wid.startswith("ws_")
        or len(wid) < 11
        or not isinstance(iat, int)
        or isinstance(iat, bool)
        or not isinstance(exp, int)
        or isinstance(exp, bool)
    ):
        raise WorkspaceAuthError(
            "Workspace session token claims are invalid.",
            status_code=401,
            code="WORKSPACE_TOKEN_INVALID",
        )

    now = int(time.time()) if now_epoch is None else int(now_epoch)
    if now >= exp:
        raise WorkspaceAuthError(
            "Workspace session token has expired. Renewing session automatically.",
            status_code=401,
            code="WORKSPACE_TOKEN_EXPIRED",
        )

    return VerifiedWorkspace(workspace_id=wid, issued_at=iat, expires_at=exp)


def enforce_workspace_match(
    authenticated_wid: str,
    body_workspace_id: Optional[str],
) -> str:
    """Reject attempts to pass another workspace's ID in the request body."""
    if body_workspace_id and body_workspace_id != authenticated_wid:
        raise WorkspaceAuthError(
            "Requested workspace ID does not match the active workspace session.",
            status_code=403,
            code="WORKSPACE_ID_MISMATCH",
        )
    return authenticated_wid
