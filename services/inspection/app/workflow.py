"""Notification outbox and surveyor tasks. Both are idempotent: the same event never produces a second row.

Customer-facing text is checked against a fraud-vocabulary filter before it is queued, so a fraud reason can never
reach a notification. Delivery is simulated (in-app); a provider can drain `outbox` later.
"""
from __future__ import annotations

import hashlib
import re

from .schemas import Attempt, DecisionLabel, Workflow, utcnow
from .storage import JsonStore

FRAUD_COPY = "Thank you. A surveyor will contact you to complete the inspection in person."
_FORBIDDEN = re.compile(r"\b(fraud\w*|suspect\w*|moir\w*|replay\w*|mismatch\w*|old video|conceal\w*|tamper\w*|fake|reject\w*|screen record\w*)\b", re.I)


def assert_customer_safe(text: str) -> str:
    m = _FORBIDDEN.search(text or "")
    if m:
        raise ValueError(f"customer text contains internal vocabulary: {m.group(0)!r}")
    return text


# Internal kinds never leave the building. Customers see only these neutral categories.
CUSTOMER_CATEGORY = {"INSPECTION_LINK": "link", "RESHOOT_REQUEST": "action_needed", "SURVEYOR_NOTICE": "surveyor_visit", "FRAUD_REFERRAL_NOTICE": "surveyor_visit",
                     "DECISION_CONFIRMED": "update"}


def _key(*parts: str) -> str:
    return hashlib.sha1(":".join(parts).encode()).hexdigest()[:16]


def enqueue(db: JsonStore, case_id: str, attempt_id: str, kind: str, text: str, variant: str = "") -> dict:
    """One message per (case, attempt, kind, variant). A retry, a double submit or a repeated override returns the existing row."""
    assert_customer_safe(text)
    from .insurer import demo_mode
    oid = _key(case_id, attempt_id, kind, variant)
    existing = db.get("outbox", oid)
    if existing:
        return existing
    row = {"id": oid, "case_id": case_id, "attempt_id": attempt_id, "kind": kind, "customer_category": CUSTOMER_CATEGORY.get(kind, "update"),
           "channel": "in_app_simulated" if demo_mode() else "gateway",
           "text": text, "status": "queued", "created_at": utcnow().isoformat()}
    db.put("outbox", oid, row)
    return row


def ensure_surveyor_task(db: JsonStore, case_id: str, attempt_id: str, internal_reasons: list[str]) -> dict:
    """Exactly one surveyor task per case. Reasons are internal and never shown to the customer."""
    tid = f"task_{case_id}_surveyor"
    existing = db.get("tasks", tid)
    if existing:
        return existing
    row = {"task_id": tid, "kind": "SURVEYOR", "case_id": case_id, "attempt_id": attempt_id, "status": "OPEN",
           "internal_reasons": internal_reasons, "created_at": utcnow().isoformat(),
           "note": "Customer was told only that a surveyor will contact them."}
    db.put("tasks", tid, row)
    return row


def after_analysis(db: JsonStore, a: Attempt) -> None:
    d = a.decision
    if d is None:
        return
    if d.workflow is Workflow.SURVEYOR:
        ensure_surveyor_task(db, a.case_id, a.attempt_id, d.reasons)
        enqueue(db, a.case_id, a.attempt_id, "SURVEYOR_NOTICE", d.customer_message)
    elif d.workflow is Workflow.FRAUD_DESK:
        enqueue(db, a.case_id, a.attempt_id, "FRAUD_REFERRAL_NOTICE", FRAUD_COPY)   # fixed copy, never the reasons
    elif d.workflow is Workflow.NONE and d.recommendation is DecisionLabel.RESHOOT:
        enqueue(db, a.case_id, a.attempt_id, "RESHOOT_REQUEST", d.customer_message)
