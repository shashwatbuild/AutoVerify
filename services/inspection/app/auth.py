"""Scoped sessions and expiring signed evidence links. No secrets are ever logged."""
from __future__ import annotations

import base64
import hmac
import hashlib
import os
import secrets
import time
from pathlib import Path

from .config import repo_root


def _load_env_file() -> None:
    f = repo_root() / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env_file()


def _dev_secret(name: str) -> str:
    """Local dev only: generate once and persist in the git-ignored .env."""
    val = os.environ.get(name)
    if val:
        return val
    if os.environ.get("PS03_ENV", "dev") not in ("dev", "test"):
        raise RuntimeError(f"{name} must be set in the environment for non-dev deployments")
    val = secrets.token_urlsafe(32)
    envf: Path = repo_root() / ".env"
    with envf.open("a") as fh:
        fh.write(f"{name}={val}\n")
    os.environ[name] = val
    return val


def signing_secret() -> bytes:
    return _dev_secret("PS03_SIGNING_SECRET").encode()


def reviewer_token() -> str:
    return _dev_secret("PS03_REVIEWER_TOKEN")


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def sign(payload: str) -> str:
    return _b64(hmac.new(signing_secret(), payload.encode(), hashlib.sha256).digest())


def make_case_token(case_id: str, ttl_s: int = 7200) -> str:
    exp = int(time.time()) + ttl_s
    payload = f"case:{case_id}:{exp}"
    return f"{_b64(payload.encode())}.{sign(payload)}"


def verify_case_token(token: str) -> str | None:
    """Returns case_id if valid and unexpired."""
    try:
        enc, sig = token.split(".", 1)
        payload = base64.urlsafe_b64decode(enc + "=" * (-len(enc) % 4)).decode()
        if not hmac.compare_digest(sig, sign(payload)):
            return None
        kind, case_id, exp = payload.split(":")
        if kind != "case" or int(exp) < time.time():
            return None
        return case_id
    except Exception:
        return None


def make_evidence_url_sig(media_id: str, exp: int) -> str:
    return sign(f"evidence:{media_id}:{exp}")


def verify_evidence_url(media_id: str, exp: int, sig: str) -> bool:
    return exp >= time.time() and hmac.compare_digest(sig, make_evidence_url_sig(media_id, exp))


def fraud_token() -> str:
    return _dev_secret("PS03_FRAUD_TOKEN")


def make_staff_token(email: str, role: str, ttl_s: int = 8 * 3600) -> str:
    payload = f"staff:{email}:{role}:{int(time.time()) + ttl_s}"
    return f"{_b64(payload.encode())}.{sign(payload)}"


def verify_staff_token(token: str) -> str | None:
    """Role if this is a valid, unexpired staff session token."""
    try:
        enc, sig = token.split(".", 1)
        payload = base64.urlsafe_b64decode(enc + "=" * (-len(enc) % 4)).decode()
        if not hmac.compare_digest(sig, sign(payload)):
            return None
        kind, _email, role, exp = payload.rsplit(":", 3)
        if kind != "staff" or int(exp) < time.time() or role not in ("reviewer", "fraud_desk"):
            return None
        return role
    except Exception:
        return None


def staff_role(authorization: str | None) -> str | None:
    """Day 2 stand-in for managed staff sign-in: one bearer token per role. Returns role or None."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    tok = authorization[7:].strip()
    legacy_default = "0" if os.environ.get("PS03_ENV") in ("prod", "production") else "1"
    if os.environ.get("PS03_LEGACY_STAFF_TOKENS", legacy_default) == "1":
        if hmac.compare_digest(tok, reviewer_token()):
            return "reviewer"
        if hmac.compare_digest(tok, fraud_token()):
            return "fraud_desk"
    return verify_staff_token(tok)


def is_reviewer(authorization: str | None) -> bool:
    return staff_role(authorization) is not None


def staff_identity(authorization: str | None) -> str | None:
    """An audit identity from an already verified session; never log bearer tokens."""
    role = staff_role(authorization)
    if not role:
        return None
    token = authorization[7:].strip()
    if verify_staff_token(token):
        enc = token.split(".", 1)[0]
        payload = base64.urlsafe_b64decode(enc + "=" * (-len(enc) % 4)).decode()
        return payload.rsplit(":", 3)[1]
    return f"shared-role-token:{role}"
