"""Optional signed HTTPS gateway adapter. Disabled unless explicitly configured by the operator.

Gateway must verify X-Signature and deduplicate X-Event-Id before sending SMS/WhatsApp.
No provider credentials or OTPs are written to logs.
"""
import hashlib
import hmac
import json
import os
import time
from urllib.parse import urlsplit

import httpx


def configured():
    url = os.environ.get("PS03_MESSAGE_GATEWAY_URL", "")
    parsed = urlsplit(url)
    return os.environ.get("PS03_GATEWAY_DELIVERY_ENABLED") == "1" and parsed.scheme == "https" and bool(parsed.hostname) and not parsed.username and len(os.environ.get("PS03_MESSAGE_GATEWAY_SECRET", "")) >= 32


def deliver(event_id, payload):
    if not configured():
        raise RuntimeError("Message gateway is not configured")
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    signature = hmac.new(os.environ["PS03_MESSAGE_GATEWAY_SECRET"].encode(), raw, hashlib.sha256).hexdigest()
    response = httpx.post(os.environ["PS03_MESSAGE_GATEWAY_URL"], content=raw,
        headers={"Content-Type": "application/json", "X-Event-Id": event_id, "X-Signature": signature}, timeout=10)
    response.raise_for_status()


def drain(db):
    if not configured():
        return
    for row in db.list("outbox"):
        if row.get("channel") != "gateway" or row.get("status") not in ("queued", "retry") or row.get("next_try", 0) > time.time() or row.get("delivery_attempts", 0) >= 5:
            continue
        oid = row["id"]
        claimed = db.compare_and_set("outbox", oid, {"status": row["status"]}, {"status": "delivering", "delivery_started": time.time()})
        if not claimed:
            continue
        case = db.get("cases", row["case_id"])
        try:
            if not case or not case.get("mobile"):
                raise RuntimeError("No destination configured")
            deliver(oid, {"category": row["customer_category"], "mobile": case["mobile"], "text": row["text"]})
        except Exception as exc:
            attempts = row.get("delivery_attempts", 0) + 1
            db.compare_and_set("outbox", oid, {"status": "delivering"}, {"status": "failed" if attempts >= 5 else "retry", "delivery_attempts": attempts,
                "next_try": time.time() + min(3600, 30 * 2 ** attempts), "delivery_error": type(exc).__name__})
        else:
            db.compare_and_set("outbox", oid, {"status": "delivering"}, {"status": "delivered", "delivered_at": time.time()})
    # Recover a process that stopped after a send. The gateway's event-id deduplication
    # prevents a retry from delivering the same message twice.
    for row in db.list("outbox"):
        if row.get("status") == "delivering" and time.time() - row.get("delivery_started", 0) > 120:
            db.compare_and_set("outbox", row["id"], {"status": "delivering"}, {"status": "retry"})
