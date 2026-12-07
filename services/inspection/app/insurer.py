"""Insurer-facing middleware layer: inspection requests in, signed status webhooks out.

Real-world shape (what the insurer's policy system integrates with):
  1. POST /api/insurer/inspections        the insurer's system asks for an inspection after it sees a lapse / transfer / add-on
  2. we send the customer a link (SMS or WhatsApp; simulated here as an in-app inbox)
  3. the customer records and uploads; analysis and human review run on our side
  4. we POST signed webhooks to the insurer: INSPECTION_APPROVED, ..._WITH_EXCLUSIONS, RESHOOT_REQUESTED, SURVEYOR_REQUIRED, ...
  5. the insurer activates own-damage cover; only then does the customer see cover as active

Everything here is a SIMULATION of the insurer and the SMS gateway: demo vehicles, demo mobile numbers, no real policy issuance.
Webhook payloads are neutral. They never contain fraud reasons. A fraud referral reaches the insurer only as SURVEYOR_REQUIRED.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from typing import Optional

import httpx
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

from . import auth, workflow
from .config import thresholds
from .schemas import Attempt, Case, CaseState, DecisionLabel, Workflow, utcnow
from .storage import JsonStore

router = APIRouter()
db = JsonStore()
INVITE_TTL_S = 72 * 3600
ELIGIBLE_TRIGGERS = {"BREAK_IN", "NO_PREVIOUS_POLICY", "OWNERSHIP_TRANSFER", "ADD_ON_UPGRADE"}
SEGMENTS = {"Hatchback", "Sedan", "Compact SUV", "SUV", "MUV"}


def demo_mode() -> bool:
    return os.environ.get("PS03_DEMO_MODE", "1") == "1" and os.environ.get("PS03_ENV", "dev") in ("dev", "test", "staging")


def insurer_key() -> str:
    return auth._dev_secret("PS03_INSURER_KEY")


def webhook_secret() -> bytes:
    return auth._dev_secret("PS03_WEBHOOK_SECRET").encode()


def require_insurer(key: Optional[str]) -> None:
    """The insurer's system authenticates with X-Insurer-Key. In demo mode the portal pages may omit it."""
    if key is not None:
        if not hmac.compare_digest(key, insurer_key()):
            raise HTTPException(401, "Invalid insurer key")
    elif not demo_mode():
        raise HTTPException(401, "X-Insurer-Key required")


# ----------------------------------------------------------------------------- timeline
def timeline_add(case_id: str, event: str, detail: str = "", once: bool = False) -> None:
    d = db.get("cases", case_id)
    if not d:
        return
    if once and any(e["event"] == event for e in d.get("timeline", [])):
        return
    d.setdefault("timeline", []).append({"at": utcnow().isoformat(), "event": event, "detail": detail})
    db.put("cases", case_id, d)


# ----------------------------------------------------------------------------- policy + webhook
def policy_get(policy_no: str) -> Optional[dict]:
    return db.get("policies", policy_no.replace("/", "-"))


def policy_put(p: dict) -> None:
    db.put("policies", p["policy_no"].replace("/", "-"), p)


def status_of(case: dict, attempt: Optional[dict]) -> str:
    """The status vocabulary the insurer sees. Neutral by design."""
    if attempt is None:
        return "LINK_OPENED" if any(e["event"] == "LINK_OPENED" for e in case.get("timeline", [])) else "LINK_SENT"
    if attempt["state"] in ("CAPTURING",):
        return "CAPTURING"
    if attempt["state"] == "ANALYZING":
        return "ANALYZING"
    d = attempt.get("decision") or {}
    conf = attempt.get("confirmed")
    wf, rec = d.get("workflow"), d.get("recommendation")
    if conf:
        if conf["label"] == "APPROVE":
            return "INSPECTION_APPROVED"
        if conf["label"] == "APPROVE_WITH_EXCLUSIONS":
            return "INSPECTION_APPROVED_WITH_EXCLUSIONS"
        if conf["label"] == "RESHOOT":
            return "RESHOOT_REQUESTED"
        if conf["label"] == "REJECT":
            return "REPAIR_REQUIRED" if wf == "REVIEWER_CONFIRM_REJECT" else "SURVEYOR_REQUIRED"   # fraud confirmation is never exposed
    if wf == "SURVEYOR" or wf == "FRAUD_DESK":
        return "SURVEYOR_REQUIRED"        # a fraud referral looks like any in-person inspection to the insurer
    if wf == "NONE" and rec == "RESHOOT":
        return "RESHOOT_REQUESTED"
    if wf == "NONE" and rec == "APPROVE":
        return "INSPECTION_APPROVED"
    if wf == "NONE" and rec == "APPROVE_WITH_EXCLUSIONS":
        return "INSPECTION_APPROVED_WITH_EXCLUSIONS"
    return "UNDER_REVIEW"


def outcome_of(attempt: Optional[dict]) -> dict:
    if not attempt or not attempt.get("decision"):
        return {}
    d = attempt["decision"]
    reg = [{"panel": r["panel"], "type": r["damage_type"], "severity": r["severity"]} for r in d.get("damage_register", [])]
    status = status_of({"timeline": []}, attempt)
    out = {"exclusions": reg if status in ("INSPECTION_APPROVED_WITH_EXCLUSIONS",) else []}
    if status == "RESHOOT_REQUESTED":
        out["reshoot_shots"] = [i.split(":", 1)[1] for i in d.get("reshoot_items", []) if i.startswith("SHOT:")]
    out["decision_confirmed_by_person"] = bool(attempt.get("confirmed"))
    return out


def _sign(body: bytes) -> str:
    return "sha256=" + hmac.new(webhook_secret(), body, hashlib.sha256).hexdigest()


def emit(case_id: str, attempt: Optional[Attempt], status: str) -> None:
    """Queue and deliver one webhook per (inspection, status, attempt). Idempotent: the same event is never sent twice."""
    c = db.get("cases", case_id)
    if not c or not c.get("policy_no"):
        return
    key = hashlib.sha1(f"{case_id}:{status}:{attempt.attempt_id if attempt else ''}".encode()).hexdigest()[:16]
    if db.get("webhooks", key):
        return
    payload = {
        "event_id": key, "type": status, "occurred_at": utcnow().isoformat(), "inspection_id": case_id, "policy_no": c["policy_no"],
        "attempt": attempt.number if attempt else 0, "outcome": outcome_of(attempt.model_dump(mode="json") if attempt else None),
    }
    body = json.dumps(payload, sort_keys=True).encode()
    row = {"event_id": key, "case_id": case_id, "type": status, "payload": payload, "signature": _sign(body), "attempts": 0,
           "status": "PENDING", "created_at": utcnow().isoformat(), "response": None}
    db.put("webhooks", key, row)
    deliver(key)


def deliver(event_id: str) -> None:
    row = db.get("webhooks", event_id)
    if not row or row["status"] == "DELIVERED":
        return
    body = json.dumps(row["payload"], sort_keys=True).encode()
    url = os.environ.get("PS03_INSURER_WEBHOOK_URL")
    row["attempts"] += 1
    try:
        if url:   # a real insurer endpoint
            r = httpx.post(url, content=body, headers={"Content-Type": "application/json", "X-Signature": row["signature"], "X-Event-Id": event_id}, timeout=10)
            ok, resp = r.status_code < 300, {"http": r.status_code}
        elif demo_mode():     # the built-in mock insurer is never a real cover acknowledgement
            resp = mock_insurer_receive(body, row["signature"], event_id)
            ok = resp["accepted"]
        else:
            raise RuntimeError("Insurer webhook endpoint is not configured")
        row["status"] = "DELIVERED" if ok else "FAILED"
        row["response"] = resp
    except Exception as exc:  # noqa: BLE001  network errors are retried later; they never affect the inspection
        row["status"] = "FAILED"
        row["response"] = {"error": type(exc).__name__}
    row["last_attempt_at"] = utcnow().isoformat()
    db.put("webhooks", event_id, row)
    if row["status"] == "DELIVERED":
        timeline_add(row["case_id"], "WEBHOOK_DELIVERED", f"{row['type']} delivered to the insurer system")


def mock_insurer_receive(body: bytes, signature: str, event_id: str) -> dict:
    """What an insurer's endpoint does: verify the signature, ignore duplicates, then update its own policy state."""
    if not hmac.compare_digest(signature, _sign(body)):
        return {"accepted": False, "reason": "bad signature"}
    seen = db.get("insurer_inbox", event_id)
    if seen:
        return {"accepted": True, "duplicate": True}
    evt = json.loads(body)
    pol = policy_get(evt["policy_no"])
    action = "no change"
    if pol:
        t = evt["type"]
        if t in ("INSPECTION_APPROVED", "INSPECTION_APPROVED_WITH_EXCLUSIONS"):
            pol["own_damage"] = "ACTIVE"
            pol["exclusions"] = evt["outcome"].get("exclusions", [])
            action = "own-damage cover ACTIVATED"
        elif t == "REPAIR_REQUIRED":
            pol["own_damage"] = "ON_HOLD_REPAIR_FIRST"
            action = "own-damage cover stays on hold: repair first"
        elif t == "SURVEYOR_REQUIRED":
            pol["own_damage"] = "ON_HOLD_SURVEYOR_VISIT"
            action = "own-damage cover on hold: surveyor visit"
        pol.setdefault("history", []).append({"at": utcnow().isoformat(), "event": t, "action": action})
        policy_put(pol)
        timeline_add(evt["inspection_id"], "POLICY_UPDATED", f"Insurer: {action}")
    db.put("insurer_inbox", event_id, {"event_id": event_id, "type": evt["type"], "received_at": utcnow().isoformat(), "action": action})
    return {"accepted": True, "action": action}


def on_attempt_update(a: Attempt) -> None:
    """Called after analysis and after a human decision. Sends a webhook only when the insurer-visible status changed."""
    case = db.get("cases", a.case_id)
    if not case or not case.get("policy_no"):
        return
    ad = a.model_dump(mode="json")
    st = status_of(case, ad)
    labels = {"INSPECTION_APPROVED": "Approved", "INSPECTION_APPROVED_WITH_EXCLUSIONS": "Approved with exclusions", "RESHOOT_REQUESTED": "Customer asked to re-record",
              "SURVEYOR_REQUIRED": "Surveyor visit required", "UNDER_REVIEW": "Under review by an inspection reviewer", "REPAIR_REQUIRED": "Repair required before cover"}
    if ad.get("confirmed"):
        timeline_add(a.case_id, "REVIEWER_DECISION", f"A person confirmed: {labels.get(st, st)}")
    else:
        timeline_add(a.case_id, "ANALYSIS_COMPLETE", labels.get(st, st))
    emit(a.case_id, a, st)


# ----------------------------------------------------------------------------- API
class Vehicle(BaseModel):
    make: str
    model: str
    colour: str
    registration_no: str
    chassis_last6: str = Field(min_length=6, max_length=6)
    segment: str = "Hatchback"
    declared_value_inr: int = Field(gt=0)
    commercial: bool = False


class InspectionRequest(BaseModel):
    policy_no: str = Field(min_length=3, max_length=40)
    customer_name: str
    mobile: str = Field(min_length=10, max_length=15)
    trigger: str
    vehicle: Vehicle
    insurer_name: str = "Demo General Insurance"


def _mask_name(n: str) -> str:
    return " ".join(p[0] + "*" * (len(p) - 1) for p in n.split())


def _mask_mobile(m: str) -> str:
    return m[:2] + "X" * (len(m) - 5) + m[-3:]


def _mask_plate(p: str) -> str:
    t = p.split()
    return " ".join(t[:2] + ["**"] + t[3:]) if len(t) == 4 else p[:4] + "**" + p[-4:]


@router.post("/api/insurer/inspections")
def create_inspection(req: InspectionRequest, request: Request, x_insurer_key: Optional[str] = Header(None), idempotency_key: Optional[str] = Header(None)) -> dict:
    require_insurer(x_insurer_key)
    existing = next((c for c in db.list("cases") if c.get("policy_no") == req.policy_no and c.get("trigger")), None)
    if existing:  # a retry of the same request must not create a second inspection
        return {**_summary(existing), "idempotent_replay": True}
    th = thresholds()
    v = req.vehicle
    if req.trigger not in ELIGIBLE_TRIGGERS:
        return {"status": "NOT_REQUIRED", "reason": "No inspection needed (for example an uninterrupted same-owner renewal).", "policy_no": req.policy_no}
    if v.commercial or v.declared_value_inr > th.idv_max_inr:
        return {"status": "PHYSICAL_SURVEY_REQUIRED", "reason": "Commercial vehicles and cars above 25 lakh need a physical surveyor.", "policy_no": req.policy_no}
    case_id = "INS-" + uuid.uuid4().hex[:8].upper()
    code = secrets.token_urlsafe(9)
    declared = {"plate_declared": v.registration_no, "chassis_last6": v.chassis_last6, "idv_inr": v.declared_value_inr, "make": v.make, "model": v.model, "colour": v.colour, "segment": v.segment}
    case = Case(case_id=case_id, invite_code=code, seeded=demo_mode(), plate_declared_masked=_mask_plate(v.registration_no), vehicle_label=f"{v.make} {v.model} · {v.colour}",
                policy_no=req.policy_no, customer_name=_mask_name(req.customer_name), mobile=req.mobile, mobile_masked=_mask_mobile(req.mobile),
                trigger=req.trigger, declared=declared, invite_expires_at=time.time() + INVITE_TTL_S)
    db.put("cases", case_id, case.model_dump(mode="json"))
    third_party = "ACTIVE" if req.trigger == "BREAK_IN" else "ACTIVE"
    policy_put({"policy_no": req.policy_no, "insurer": req.insurer_name, "case_id": case_id, "third_party": third_party, "own_damage": "ON_HOLD",
                "own_damage_note": "Own-damage cover cannot start until the inspection is approved.", "exclusions": [], "history": [{"at": utcnow().isoformat(), "event": "INSPECTION_REQUESTED", "action": "own-damage cover on hold"}]})
    base = os.environ.get("PS03_PUBLIC_BASE_URL") or str(request.base_url).rstrip("/")
    link = f"{base}/c/{code}"
    text = (f"{req.insurer_name}: to start own-damage cover on your {v.make} {v.model} we need a short video of the car. "
            f"Open {link} on your phone. The link works for 72 hours.")
    workflow.enqueue(db, case_id, "link", "INSPECTION_LINK", text)
    timeline_add(case_id, "INSPECTION_REQUESTED", f"{req.insurer_name} requested an inspection ({req.trigger})")
    timeline_add(case_id, "LINK_SENT", f"SMS (simulated) to {_mask_mobile(req.mobile)}")
    return _summary(db.get("cases", case_id), link=link)


def _latest_attempt(case: dict) -> Optional[dict]:
    return db.get("attempts", case["attempts"][-1]) if case.get("attempts") else None


def _summary(case: dict, link: Optional[str] = None) -> dict:
    att = _latest_attempt(case)
    pol = policy_get(case["policy_no"]) if case.get("policy_no") else None
    return {"inspection_id": case["case_id"], "policy_no": case.get("policy_no"), "status": status_of(case, att), "customer": case.get("customer_name"),
            "mobile": case.get("mobile_masked"), "vehicle": case["vehicle_label"], "plate": case["plate_declared_masked"], "trigger": case.get("trigger"),
            "link": link, "own_damage_cover": (pol or {}).get("own_damage"), "third_party_cover": (pol or {}).get("third_party"), "created_at": case["created_at"]}


@router.get("/api/insurer/inspections")
def list_inspections(x_insurer_key: Optional[str] = Header(None)) -> list[dict]:
    require_insurer(x_insurer_key)
    rows = [_summary(c) for c in db.list("cases") if c.get("policy_no")]
    return sorted(rows, key=lambda r: r["created_at"], reverse=True)


@router.get("/api/insurer/inspections/{inspection_id}")
def get_inspection(inspection_id: str, x_insurer_key: Optional[str] = Header(None)) -> dict:
    require_insurer(x_insurer_key)
    c = db.get("cases", inspection_id)
    if not c or not c.get("policy_no"):
        raise HTTPException(404, "Not found")
    att = _latest_attempt(c)
    deliveries = [{k: w[k] for k in ("event_id", "type", "status", "attempts", "signature", "created_at", "payload", "response")} for w in db.list("webhooks") if w["case_id"] == inspection_id]
    msgs = [{"text": r["text"], "at": r["created_at"], "category": r.get("customer_category")} for r in db.list("outbox") if r["case_id"] == inspection_id]
    return {**_summary(c), "timeline": c.get("timeline", []), "outcome": outcome_of(att), "policy": policy_get(c["policy_no"]), "webhook_deliveries": sorted(deliveries, key=lambda w: w["created_at"]),
            "messages_sent_to_customer": msgs, "attempts": len(c.get("attempts", []))}


@router.get("/api/insurer/policies/{policy_no}")
def get_policy(policy_no: str, x_insurer_key: Optional[str] = Header(None)) -> dict:
    require_insurer(x_insurer_key)
    p = policy_get(policy_no)
    if not p:
        raise HTTPException(404, "Not found")
    return p


@router.get("/api/insurer/integration")
def integration_info(request: Request) -> dict:
    """What an insurer's engineers need: endpoints, auth header, webhook format and signature rule. No secrets."""
    base = os.environ.get("PS03_PUBLIC_BASE_URL") or str(request.base_url).rstrip("/")
    return {"base_url": base, "auth_header": "X-Insurer-Key", "create": "POST /api/insurer/inspections", "status": "GET /api/insurer/inspections/{id}",
            "webhook": {"method": "POST", "headers": ["X-Signature: sha256=<hex HMAC-SHA256 of the raw body, key = shared webhook secret>", "X-Event-Id: <idempotency key>"],
                        "events": ["INSPECTION_APPROVED", "INSPECTION_APPROVED_WITH_EXCLUSIONS", "RESHOOT_REQUESTED", "SURVEYOR_REQUIRED", "UNDER_REVIEW", "REPAIR_REQUIRED"],
                        "delivery": "at-least-once; dedupe on event_id", "configured_url": bool(os.environ.get("PS03_INSURER_WEBHOOK_URL"))},
            "demo_mode": demo_mode()}


# ----------------------------------------------------------------------------- demo-only helpers (simulated phone and simulated SMS gateway)
@router.get("/api/demo/inbox")
def demo_inbox(mobile: str) -> dict:
    """A simulated phone's SMS inbox. Demo mode only. In production this is the customer's real phone, not an API."""
    if not demo_mode():
        raise HTTPException(404, "Not found")
    cases = [c for c in db.list("cases") if c.get("mobile") and c["mobile"].endswith(mobile[-10:])]
    out = []
    for c in cases:
        for r in db.list("outbox"):
            if r["case_id"] == c["case_id"]:
                out.append({"at": r["created_at"], "from": "INSURER", "text": r["text"], "category": r.get("customer_category"), "inspection_id": c["case_id"]})
    return {"mobile": mobile, "messages": sorted(out, key=lambda m: m["at"], reverse=True)}


@router.get("/api/demo/links")
def demo_links(request: Request) -> dict:
    """Demo mode only: the address to open on a phone on the same Wi-Fi (this machine's LAN address, same port and scheme)."""
    if not demo_mode():
        raise HTTPException(404, "Not found")
    import socket
    ip = os.environ.get("PS03_LAN_IP", "")
    if not ip:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sk:
                sk.connect(("10.255.255.255", 1)); ip = sk.getsockname()[0]   # no packet is sent; this only picks the outgoing interface
        except OSError:
            ip = request.url.hostname or "localhost"
    port = f":{request.url.port}" if request.url.port else ""
    base = f"{request.url.scheme}://{ip}{port}"
    return {"phone_login": f"{base}/login", "base": base, "demo_mobile": "9876500001"}


@router.get("/api/demo/phones")
def demo_phones() -> list[dict]:
    if not demo_mode():
        raise HTTPException(404, "Not found")
    seen: dict[str, str] = {}
    for c in db.list("cases"):
        if c.get("mobile"):
            seen[c["mobile"]] = c.get("customer_name") or ""
    return [{"mobile": m, "name": n} for m, n in seen.items()]
