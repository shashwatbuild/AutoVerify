"""Staff accounts for the human reviewers (and the fraud desk): email + password sign-in, signed session tokens.

Passwords are never stored: only a salted PBKDF2-HMAC-SHA256 hash. After 5 wrong tries an account is locked for 15 minutes.
Demo accounts exist only when PS03_ENV is dev or test. A real deployment creates its accounts with `create_staff` (or sets up managed sign-in)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from typing import Optional

PBKDF2_ROUNDS = 200_000
MAX_TRIES, LOCK_SECONDS = 5, 15 * 60
ROLES = ("reviewer", "fraud_desk")
DEMO_PASSWORD = "Review@2026"
DEMO = [("reviewer@demo.in", "Asha Reviewer", "reviewer"), ("fraud@demo.in", "Ravi, Fraud desk", "fraud_desk")]
_fails: dict[str, list[float]] = {}


def hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ROUNDS)
    return f"pbkdf2${PBKDF2_ROUNDS}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def check_password(password: str, stored: str) -> bool:
    try:
        _, rounds, salt, dk = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(rounds))
        return hmac.compare_digest(got, base64.b64decode(dk))
    except Exception:
        return False


def _id(email: str) -> str:
    return hashlib.sha256(email.lower().encode()).hexdigest()[:32]   # the store only accepts plain ids


def create_staff(db, email: str, name: str, role: str, password: str) -> None:
    if role not in ROLES:
        raise ValueError("unknown role")
    db.put("staff", _id(email), {"email": email.lower(), "name": name, "role": role, "password": hash_password(password), "created": time.time()})


def seed_demo(db) -> None:
    if os.environ.get("PS03_ENV", "dev") not in ("dev", "test"):
        return
    for email, name, role in DEMO:
        if not db.get("staff", _id(email)):
            create_staff(db, email, name, role, DEMO_PASSWORD)


def seed_from_env(db) -> None:
    """A real deployment (staging, prod) has no demo accounts. One reviewer can be created from environment variables
    (PS03_SEED_REVIEWER_EMAIL / _PASSWORD / _NAME / _ROLE). Never overwrites an existing account, so a changed password
    in the environment does not silently replace one set later."""
    email, password = os.environ.get("PS03_SEED_REVIEWER_EMAIL", "").strip(), os.environ.get("PS03_SEED_REVIEWER_PASSWORD", "")
    if not email or not password:
        return
    if len(password) < 10:
        raise RuntimeError("PS03_SEED_REVIEWER_PASSWORD must be at least 10 characters")
    if not db.get("staff", _id(email)):
        create_staff(db, email, os.environ.get("PS03_SEED_REVIEWER_NAME", "Reviewer"), os.environ.get("PS03_SEED_REVIEWER_ROLE", "reviewer"), password)


def locked(email: str) -> bool:
    now = time.time()
    recent = [t for t in _fails.get(email, []) if now - t < LOCK_SECONDS]
    _fails[email] = recent
    return len(recent) >= MAX_TRIES


def login(db, email: str, password: str) -> Optional[dict]:
    """The account on success; None for a wrong email or password (the two are never told apart)."""
    email = (email or "").strip().lower()
    if not email or locked(email):
        return None
    acc = db.get("staff", _id(email))
    ok = check_password(password or "", acc["password"]) if acc else check_password(password or "", hash_password("x"))   # same work either way
    if not (acc and ok):
        _fails.setdefault(email, []).append(time.time())
        return None
    _fails.pop(email, None)
    return acc
