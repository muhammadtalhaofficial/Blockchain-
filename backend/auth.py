"""
VeriFlow lightweight auth (stdlib only — no external crypto deps).

Passwords are hashed with PBKDF2-HMAC-SHA256 (per-user salt). Sessions are
stateless HMAC-signed tokens (compact JWT-like). Good enough for the testnet
demo; swap in a managed auth provider for production.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import time
from typing import Annotated, Optional

from fastapi import Depends, Header, HTTPException

SECRET = os.environ.get("VERIFLOW_SECRET", "veriflow-dev-secret-change-me").encode()
TOKEN_TTL = 7 * 24 * 3600  # 7 days
_PBKDF2_ROUNDS = 200_000
ROLES = {"business", "investor", "admin"}
# Accounts that are granted the admin role on registration/login.
ADMIN_EMAILS = {
    e.strip().lower()
    for e in os.environ.get("VERIFLOW_ADMINS", "admin@veriflow.io").split(",")
    if e.strip()
}


def hash_password(password: str) -> tuple[str, str]:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), _PBKDF2_ROUNDS)
    return dk.hex(), salt


def verify_password(password: str, password_hash: str, salt: str) -> bool:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), _PBKDF2_ROUNDS)
    return hmac.compare_digest(dk.hex(), password_hash)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def sign_token(user_id: int, email: str, role: str) -> str:
    payload = {"uid": user_id, "email": email, "role": role, "exp": int(time.time()) + TOKEN_TTL}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    sig = _b64(hmac.new(SECRET, body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def verify_token(token: str) -> Optional[dict]:
    try:
        body, sig = token.split(".", 1)
    except ValueError:
        return None
    expected = _b64(hmac.new(SECRET, body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        payload = json.loads(_unb64(body))
    except (ValueError, json.JSONDecodeError):
        return None
    if payload.get("exp", 0) < int(time.time()):
        return None
    return payload


# ── TOTP 2FA (RFC 6238, stdlib only) ──────────────────────────────────────
_B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"


def generate_totp_secret() -> str:
    """A base32 secret compatible with Google Authenticator / Authy."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _b32decode(secret: str) -> bytes:
    pad = "=" * (-len(secret) % 8)
    return base64.b32decode(secret.upper() + pad)


def totp_at(secret: str, counter: int) -> str:
    key = _b32decode(secret)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def totp_now(secret: str, period: int = 30) -> str:
    return totp_at(secret, int(time.time()) // period)


def verify_totp(secret: str, code: str, period: int = 30, window: int = 1) -> bool:
    """Accept the current code ± `window` steps to tolerate clock drift."""
    if not secret or not code or not code.strip().isdigit():
        return False
    code = code.strip()
    counter = int(time.time()) // period
    for drift in range(-window, window + 1):
        if hmac.compare_digest(totp_at(secret, counter + drift), code):
            return True
    return False


def totp_uri(secret: str, email: str, issuer: str = "VeriFlow") -> str:
    """otpauth:// URI for QR provisioning."""
    from urllib.parse import quote

    label = quote(f"{issuer}:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"


# ── 2FA recovery / backup codes ───────────────────────────────────────────
def generate_recovery_codes(n: int = 10) -> list[str]:
    """Human-friendly one-time backup codes, e.g. 'a1b2-c3d4'."""
    codes = []
    for _ in range(n):
        raw = secrets.token_hex(4)  # 8 hex chars
        codes.append(f"{raw[:4]}-{raw[4:]}")
    return codes


def _normalize_code(code: str) -> str:
    return code.strip().lower().replace("-", "").replace(" ", "")


def hash_recovery_code(code: str) -> str:
    return hashlib.sha256((_normalize_code(code) + SECRET.decode(errors="ignore")).encode()).hexdigest()


def resolve_role(email: str, requested: str) -> str:
    if email.strip().lower() in ADMIN_EMAILS:
        return "admin"
    return requested if requested in ROLES else "business"


def current_user(authorization: Annotated[Optional[str], Header()] = None) -> dict:
    """Require a valid Bearer token; returns the token payload (uid, email, role)."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    payload = verify_token(authorization.split(" ", 1)[1].strip())
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return payload


def optional_user(authorization: Annotated[Optional[str], Header()] = None) -> Optional[dict]:
    """Return the user payload if a valid token is present, else None (no error)."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    return verify_token(authorization.split(" ", 1)[1].strip())


def admin_user(authorization: Annotated[Optional[str], Header()] = None) -> dict:
    user = current_user(authorization)
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


CurrentUser = Annotated[dict, Depends(current_user)]
OptionalUser = Annotated[Optional[dict], Depends(optional_user)]
AdminUser = Annotated[dict, Depends(admin_user)]
