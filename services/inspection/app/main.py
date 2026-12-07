"""FastAPI service: invite -> case session -> attempt -> finalize -> status; reviewer evidence access.

Access model (every request re-checks ownership; blocked responses reveal nothing about other cases):
  * customer: case-scoped token from redeeming an invite. Can touch only its own case.
  * reviewer: bearer token (PS03_REVIEWER_TOKEN). Day 1 stand-in for managed staff sign-in.
  * evidence bytes: only via /api/evidence/{id} with an expiring signed link or the reviewer bearer.
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from . import auth
from .config import messages, repo_root, shot_titles, shots_config, thresholds
from .pipeline import process_attempt
from . import workflow
from . import insurer
from . import jobs, assessment
import hashlib
from .schemas import (
    Attempt, CaptureManifest, Case, CaseState, DecisionLabel, MediaAsset, ObservationState, Provenance, ShotCode, Workflow, utcnow,
)
from .storage import JsonStore, PrivateStorage
from .vision import get_provider

MAX_RECORDING = int(os.environ.get("PS03_MAX_RECORDING_BYTES", 200 * 1024 * 1024))
MAX_FRAME = 8 * 1024 * 1024
MAX_FRAMES = 24
ATTEMPT_TTL_S = 6 * 3600

app = FastAPI(title="PS-03 Motor Self-Inspection", version="0.1.0-day1")
app.include_router(insurer.router)   # must precede the SPA catch-all route
db = JsonStore()
storage = PrivateStorage()
_finalize_lock = threading.Lock()

# Seeded demo cases. Fictional vehicles and simulated policy state. Invite codes are demo-only.
SEEDS = {
    "DEMO-0001": dict(invite="demo-clean-0001", vehicle="Demo car · red", plate_declared="MH 53 XV 3282",
                      plate_masked="MH 53 ** 3282", chassis_last6="817621", idv_inr=575000),
    "DEMO-0003": dict(invite="demo-zeros-0003", vehicle="Maruti Swift · silver", plate_declared="MH 12 WM 3282",
                      plate_masked="MH 12 ** 3282", chassis_last6="007123", idv_inr=640000),
    # Rehearsal cases: used only by evaluation/rehearsal.py, so phone-test cases stay untouched.
    "DEMO-0004": dict(invite="demo-rehearse-0004", vehicle="Kia Sonet · white", plate_declared="UP 00 AB 1216", plate_masked="UP 00 ** 1216", chassis_last6="924003", idv_inr=1500000),
    "DEMO-0005": dict(invite="demo-rehearse-0005", vehicle="Honda City · white", plate_declared="KA 05 MN 4821", plate_masked="KA 05 ** 4821", chassis_last6="318254", idv_inr=1100000),
    "DEMO-0006": dict(invite="demo-rehearse-0006", vehicle="Tata Tiago · black", plate_declared="TS 08 ZS 8317", plate_masked="TS 08 ** 8317", chassis_last6="656790", idv_inr=520000),
    "DEMO-0007": dict(invite="demo-rehearse-0007", vehicle="Mahindra Scorpio · green", plate_declared="MH 57 XF 2840", plate_masked="MH 57 ** 2840", chassis_last6="915072", idv_inr=1400000),
    # PanelPilot phone-test cases (fresh inspections for consented footage of a known dent, a known scratch, and a clean/reflective panel).
    "DEMO-0008": dict(invite="demo-pp-dent-0008", vehicle="Test car A · dent test", plate_declared="MH 01 AB 1111", plate_masked="MH 01 ** 1111", chassis_last6="100001", idv_inr=500000),
    "DEMO-0009": dict(invite="demo-pp-scratch-0009", vehicle="Test car B · scratch test", plate_declared="MH 01 AB 2222", plate_masked="MH 01 ** 2222", chassis_last6="100002", idv_inr=500000),
    "DEMO-0010": dict(invite="demo-pp-clean-0010", vehicle="Test car C · clean/reflective test", plate_declared="MH 01 AB 3333", plate_masked="MH 01 ** 3333", chassis_last6="100003", idv_inr=500000),
    "DEMO-0002": dict(invite="demo-dent-0002", vehicle="Tata Nexon · blue", plate_declared="BR 11 GW 3169",
                      plate_masked="BR 11 ** 3169", chassis_last6="402713", idv_inr=980000),
}


DEMO_OWNERS = {"DEMO-0001": "Aarav Verma", "DEMO-0002": "Priya Nair", "DEMO-0003": "Rohan Iyer", "DEMO-0004": "Sneha Kulkarni",
               "DEMO-0005": "Imran Sheikh", "DEMO-0006": "Meera Reddy", "DEMO-0007": "Vikram Singh", "DEMO-0008": "Test Owner A",
               "DEMO-0009": "Test Owner B", "DEMO-0010": "Test Owner C"}   # fictional people, for the demo cases only


def _seed_cases() -> None:
    if not insurer.demo_mode():
        return
    for n, (cid, s) in enumerate(SEEDS.items(), start=1):
        mobile = f"98765000{int(cid[-2:]):02d}"   # demo customers sign in with these numbers (demo mode shows the code)
        row = db.get("cases", cid)
        if not row:
            db.put("cases", cid, Case(case_id=cid, invite_code=s["invite"], plate_declared_masked=s["plate_masked"], vehicle_label=s["vehicle"],
                                      customer_name=DEMO_OWNERS.get(cid, "A**** V****"), mobile=mobile, mobile_masked=mobile[:2] + "XXXXX" + mobile[-3:]).model_dump(mode="json"))
        elif row.get("seeded", True) and row.get("vehicle_label") != s["vehicle"]:   # the demo car colours now match the photos shown for them
            row["vehicle_label"] = s["vehicle"]
            db.put("cases", cid, row)
        elif cid in DEMO_OWNERS and row.get("customer_name") != DEMO_OWNERS[cid]:   # demo cases now carry a fictional owner name
            row["customer_name"] = DEMO_OWNERS[cid]
            db.put("cases", cid, row)
        elif not row.get("mobile"):
            row.update(customer_name=row.get("customer_name") or "A**** V****", mobile=mobile, mobile_masked=mobile[:2] + "XXXXX" + mobile[-3:])
            db.put("cases", cid, row)


_seed_cases()
from . import staff as staff_accounts
staff_accounts.seed_demo(db)
staff_accounts.seed_from_env(db)
if os.environ.get("PS03_SEED_REVIEW_DEMO") == "1" and insurer.demo_mode():   # demo: two cases always waiting for a reviewer
    from . import demo_review
    demo_review.seed(db, storage)
auth.signing_secret(); auth.reviewer_token(); auth.fraud_token()  # fail fast outside dev; generate git-ignored dev secrets once


# ------------------------------------------------------------------------- helpers
def _case(case_id: str) -> Case:
    d = db.get("cases", case_id)
    if not d:
        raise HTTPException(404, "Not found")
    return Case(**d)


def _attempt(attempt_id: str) -> Attempt:
    try:
        d = db.get("attempts", attempt_id)
    except ValueError:
        d = None
    if not d:
        raise HTTPException(404, "Not found")
    return Attempt(**d)


def customer_case_id(authorization: Optional[str] = Header(None)) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in with your inspection link")
    cid = auth.verify_case_token(authorization[7:].strip())
    if not cid:
        raise HTTPException(401, "Your session has expired. Open your inspection link again.")
    return cid


def reviewer_only(authorization: Optional[str] = Header(None)) -> str:
    role = auth.staff_role(authorization)
    if not role:
        raise HTTPException(401, "Reviewer sign-in required")
    return role


# An unreadable required ID is fixed by re-recording the shot that shows it.
ID_SHOTS = {"PLATE_FRONT": ["FRONT"], "PLATE_REAR": ["REAR"], "PLATE": ["FRONT", "REAR"], "CHASSIS": ["CHASSIS_NUMBER"]}


def _label(item: str) -> str:
    kind, _, val = item.partition(":")
    if kind == "SHOT":
        return shot_titles().get(val, val.replace("_", " ").title())
    if kind == "ID":
        return {"PLATE": "Number plates", "PLATE_FRONT": "Front number plate", "PLATE_REAR": "Rear number plate",
                "CHASSIS": "Chassis number"}.get(val, val.title())
    return {"TOO_DARK": "Better light (daylight or a bright light)", "TOO_BLURRY": "Walk slowly, hold the phone with both hands", "TECHNICAL_RECOVERY": "Record a complete new inspection"}.get(val, val)


BODY_BY_MODEL = {"i20": "hatch", "swift": "hatch", "tiago": "hatch", "baleno": "hatch", "alto": "hatch", "wagon": "hatch", "polo": "hatch",
                 "city": "sedan", "verna": "sedan", "dzire": "sedan", "amaze": "sedan", "ciaz": "sedan", "virtus": "sedan", "slavia": "sedan",
                 "nexon": "suv", "seltos": "suv", "creta": "suv", "scorpio": "suv", "brezza": "suv", "venue": "suv", "xuv": "suv", "thar": "suv",
                 "innova": "suv", "ertiga": "suv", "fortuner": "suv", "harrier": "suv", "punch": "suv"}


DEMO_MODEL_YEAR = {"i20": 2021, "swift": 2020, "seltos": 2021, "city": 2022, "tiago": 2021, "scorpio": 2022, "nexon": 2022}


def car_info(case: Case) -> dict:
    """Body style and colour for the customer's 3D car. From the declared vehicle; a body TYPE, not an exact model."""
    d = case.declared or {}
    label = case.vehicle_label
    model = (d.get("model") or label.split("·")[0]).lower()
    colour = (d.get("colour") or (label.split("·")[1] if "·" in label else "")).strip().lower()
    seg = (d.get("segment") or "").lower()
    body = "suv" if "suv" in seg or "muv" in seg else "sedan" if "sedan" in seg else "hatch" if "hatch" in seg else next((b for k, b in BODY_BY_MODEL.items() if k in model), "hatch")
    out = {"body": body, "colour": colour.split()[0] if colour else "silver"}
    year = d.get("year") or d.get("model_year")
    if not year and label.count("·") >= 2 and label.split("·")[2].strip().isdigit():
        year = label.split("·")[2].strip()
    if not year and case.seeded:
        year = next((y for k, y in DEMO_MODEL_YEAR.items() if k in model), None)   # fictional demo data
    if year and str(year).isdigit() and 1980 <= int(year) <= 2100:
        out["year"] = int(year)
    return out


def _rc_view(case: Case) -> dict:
    """What the customer's own RC step looks like. Reviewer-only flags (mismatch with an insurer record) are never included."""
    rc = case.rc or {}
    state = "confirmed" if rc.get("confirmed") else "read" if rc.get("fields") else "none"
    return {"state": state, "self_serve": case.trigger == "SELF_SERVE", "fields": rc.get("fields") if state == "read" else None,
            "chassis_last6": rc.get("chassis_last6") if state == "read" else None}


def customer_projection(case: Case, attempt: Optional[Attempt]) -> dict:
    """Customer-safe: no internal reasons, no fraud pattern, no findings, no media ids."""
    out = {
        "case_id": case.case_id,
        "vehicle": case.vehicle_label,
        "plate": case.plate_declared_masked,
        "state": case.state.value,
        "demo_notice": "Demo case: vehicle and policy state are simulated." if case.seeded else None,
        "message": None,
        "reshoot_items": [],
        "reshoot_labels": [],
        "reshoot_shots": [],
        "full_redo": False,
        "car": car_info(case),
        "policy_no": case.policy_no,
        "owner": (case.customer_name or "").split(" ")[0] or None,
        "mobile": case.mobile_masked,
        "rc": _rc_view(case),
    }
    if case.policy_no:   # cover state comes from the insurer system, never from our own opinion
        pol = insurer.policy_get(case.policy_no) or {}
        od = pol.get("own_damage")
        out["cover"] = {"own_damage": od, "text": {
            "ON_HOLD": "Own-damage cover starts after your inspection is approved by your insurer.",
            "ACTIVE": "Own-damage cover is active (confirmed by your insurer).",
            "ON_HOLD_REPAIR_FIRST": "Own-damage cover is on hold until the repair is done and the car is re-inspected.",
            "ON_HOLD_SURVEYOR_VISIT": "Own-damage cover is on hold until the surveyor visit is complete."}.get(od, ""),
            "third_party": "Third-party cover is active." if pol.get("third_party") == "ACTIVE" else ""}
    if attempt and attempt.state is CaseState.ANALYZING:
        out["message"] = "We are checking your recording. This usually takes under a minute."
        return out
    if attempt and attempt.decision:
        d = attempt.decision
        out["message"] = d.customer_message
        if attempt.confirmed:  # a person has confirmed: release the final wording
            c = attempt.confirmed
            fraud = d.workflow is Workflow.FRAUD_DESK   # an escalated case only ever tells the customer the fixed neutral copy
            if not fraud:
                out["decision"] = c["label"]   # the person's outcome only; the reviewer's own reason stays inside
            if c["label"] == DecisionLabel.REJECT.value and d.workflow is Workflow.REVIEWER_CONFIRM_REJECT:
                out["message"] = d.message_after_confirmation or d.customer_message
            elif c["label"] == DecisionLabel.REJECT.value and not fraud:
                out["message"] = "A reviewer checked your inspection and could not approve it. Your insurer will contact you."
            elif c["label"] in (DecisionLabel.APPROVE.value, DecisionLabel.APPROVE_WITH_EXCLUSIONS.value):
                m = messages()
                reg = c.get("register_text")
                out["message"] = m["approve_with_exclusions"].format(register=reg) if reg else m["approve"]
            out["outcome_pending_insurer_confirmation"] = c["label"] in ("APPROVE", "APPROVE_WITH_EXCLUSIONS")
        elif d.workflow is Workflow.NONE and d.recommendation in (DecisionLabel.APPROVE, DecisionLabel.APPROVE_WITH_EXCLUSIONS):
            out["outcome_pending_insurer_confirmation"] = True
        items = [i for i in d.reshoot_items if i.startswith(("SHOT:", "ID:", "QUALITY:"))]
        out["reshoot_items"] = items
        out["reshoot_labels"] = [_label(i) for i in items]
        shots_: list[str] = []
        for i in items:
            kind, _, val = i.partition(":")
            for sh in ([val] if kind == "SHOT" else ID_SHOTS.get(val, []) if kind == "ID" else []):
                if sh not in shots_:
                    shots_.append(sh)
        out["reshoot_shots"] = shots_
        out["full_redo"] = attempt.technical_replacement or any(i.startswith("QUALITY:TOO_DARK") for i in items)
    return out


# ----------------------------------------------------------------------- public API
@app.get("/api/health")
def health(deep: bool = False) -> dict:
    """`?deep=1` also loads the damage model and runs it once, so a deployment can prove real results are possible."""
    from .vision import panelpilot, carcheck
    prov = os.environ.get("PS03_VISION_PROVIDER", "fixture")
    return {
        "detector": panelpilot.status(deep),
        "car_check": carcheck.status(),
        "fixtures_allowed": os.environ.get("PS03_ALLOW_FIXTURE", "1") != "0",
        "ok": True,
        "version": app.version,
        "env": os.environ.get("PS03_ENV", "dev"),
        "vision_provider": prov,
        "gemini_key_configured": bool(os.environ.get("GEMINI_API_KEY")),
        "external_vision_on_uploads": os.environ.get("PS03_EXTERNAL_VISION_ON_UPLOADS") == "1",
        "storage": "sqlite-wal-private-files",
        "assessment_policy": assessment.policy()["version"],
        "automatic_real_vehicle_decisions": assessment.automation_ready(),
        "config": {"thresholds": thresholds().version, "shots": shots_config()["version"], "messages": messages()["version"]},
    }


@app.get("/api/shots")
def get_shots() -> dict:
    return shots_config()


class Redeem(BaseModel):
    code: str


class OtpRequest(BaseModel):
    mobile: str = Field(min_length=10, max_length=15)


class LoginRequest(BaseModel):
    mobile: str = Field(min_length=10, max_length=15)
    otp: str = Field(min_length=4, max_length=8)


# OTP digests and rate windows live in the local transactional store; no plaintext OTP logs.


def _m10(mobile: str) -> str:
    return re.sub(r"\D", "", mobile)[-10:]


def _otp_digest(mobile10: str, otp: str) -> str:
    key = auth.signing_secret()
    return hmac.new(key if isinstance(key, bytes) else str(key).encode(), f"{mobile10}:{otp}".encode(), "sha256").hexdigest()


@app.post("/api/auth/otp")
def send_otp(body: OtpRequest) -> dict:
    """Step 1 of customer sign-in. Never says whether the number is known. No SMS gateway is wired yet, so outside demo mode
    the code is only written to the server log; in demo mode it is returned so a tester can sign in."""
    m = _m10(body.mobile)
    if not re.fullmatch(r"[6-9]\d{9}", m):
        raise HTTPException(400, "Enter a valid 10-digit mobile number.")
    demo = insurer.demo_mode()
    from . import notifications
    if not demo and not notifications.configured():
        raise HTTPException(503, "Sign-in delivery is unavailable. Contact support or use your inspection link.")
    if not demo:
        key = hashlib.sha256(m.encode()).hexdigest()
        with db.transaction():
            limit = db.get("otp_limits", key) or {"times": []}
            recent = [t for t in limit["times"] if time.time() - t < 600]
            if len(recent) >= 3:
                raise HTTPException(429, "Please wait before requesting another code.")
            db.put("otp_limits", key, {"times": recent + [time.time()]})
    otp = "123456" if demo else f"{secrets.randbelow(10**6):06d}"
    out: dict = {"sent": True}
    db.put("otp_sessions", m, {"digest": _otp_digest(m, otp), "exp": time.time() + 600, "tries": 0})   # any valid number: new customers start a self-serve inspection
    if demo:
        out["demo_otp"] = otp
    else:
        try:
            notifications.deliver(uuid.uuid4().hex, {"category": "sign_in", "mobile": m, "text": f"Your inspection sign-in code is {otp}. It expires in 10 minutes."})
        except Exception:
            db.delete("otp_sessions", m)
            raise HTTPException(503, "Sign-in delivery is temporarily unavailable.")
    return out


@app.get("/api/auth/lookup")
def lookup_mobile(mobile: str) -> dict:
    """DEMO ONLY: shows the car, owner and registration number that a typed mobile number belongs to, so the login page is useful to a
    tester. A real deployment must not do this before sign-in (it would tell anyone who owns which car), so it is off outside demo mode."""
    if not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    m = _m10(mobile)
    case = next((Case(**c) for c in db.list("cases") if (c.get("mobile") or "").endswith(m)), None)
    if not case:
        return {"found": False}
    info = car_info(case)
    return {"found": True, "name": case.customer_name, "vehicle": case.vehicle_label.split("·")[0].strip(), "colour": info.get("colour"),
            "year": info.get("year"), "body": info.get("body"), "plate": (case.declared or {}).get("plate_declared") or SEEDS.get(case.case_id, {}).get("plate_declared") or case.plate_declared_masked,
            "policy_no": case.policy_no, "state": case.state.value}


@app.post("/api/auth/login")
def login(body: LoginRequest) -> dict:
    m = _m10(body.mobile)
    with db.transaction():
        row = db.get("otp_sessions", m)
        if not row or row["exp"] < time.time() or row["tries"] >= 5:
            raise HTTPException(401, "That code has expired. Ask for a new one.")
        row["tries"] += 1
        db.put("otp_sessions", m, row)
        valid = hmac.compare_digest(row["digest"], _otp_digest(m, body.otp.strip()))
        if valid:
            db.delete("otp_sessions", m)
    if not valid:
        raise HTTPException(401, "That code isn't right. Please try again.")
    mine = [Case(**c) for c in db.list("cases") if (c.get("mobile") or "").endswith(m)]
    if not mine:   # a new customer: start a self-serve draft inspection for this number
        cid = "SELF-" + uuid.uuid4().hex[:8].upper()
        fresh = Case(case_id=cid, invite_code=secrets.token_urlsafe(9), plate_declared_masked="Pending RC", vehicle_label="Your car", seeded=False,
                     trigger="SELF_SERVE", mobile=m, mobile_masked=insurer._mask_mobile(m))
        with db.transaction():
            db.put("cases", cid, fresh.model_dump(mode="json"))
        insurer.timeline_add(cid, "SELF_SERVE_STARTED", "Customer signed in and started an inspection")
        mine = [fresh]
    open_states = (CaseState.DRAFT, CaseState.CAPTURING, CaseState.RESHOOT_REQUIRED)
    case = next((c for c in reversed(mine) if c.state in open_states), mine[-1])
    last = _attempt(case.attempts[-1]) if case.attempts else None
    insurer.timeline_add(case.case_id, "LINK_OPENED", "Customer signed in to start the inspection", once=True)
    return {"token": auth.make_case_token(case.case_id), "case": customer_projection(case, last)}


@app.post("/api/invites/redeem")
def redeem(body: Redeem) -> dict:
    for c in db.list("cases"):
        if c["invite_code"] == body.code.strip():
            if c.get("invite_expires_at") and c["invite_expires_at"] < time.time():
                raise HTTPException(410, "This inspection link has expired. Ask your insurer to send a new one.")
            case = Case(**c)
            insurer.timeline_add(case.case_id, "LINK_OPENED", "Customer opened the inspection link", once=True)
            last = _attempt(case.attempts[-1]) if case.attempts else None
            return {"token": auth.make_case_token(case.case_id), "case": customer_projection(case, last)}
    raise HTTPException(404, "This inspection link is not valid.")


MAX_RC_IMAGE = 8 * 1024 * 1024


def _clean_rc_image(raw: bytes) -> bytes:
    """Re-encode as a plain JPEG (max 2000 px): proves it is an image and drops EXIF such as GPS."""
    import io
    from PIL import Image, ImageOps
    try:
        with Image.open(io.BytesIO(raw)) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
    except Exception:
        raise HTTPException(400, "That doesn't look like a photo. Please take it again.")
    im.thumbnail((2000, 2000))
    out = io.BytesIO(); im.save(out, "JPEG", quality=88)
    return out.getvalue()


@app.post("/api/cases/{case_id}/rc")
def read_my_rc(case_id: str, front: UploadFile = File(...), back: Optional[UploadFile] = File(None), who: str = Depends(customer_case_id)) -> dict:
    """The customer's RC photos (front required, back optional). Stored privately with the case, read locally by OCR, and returned as
    fields with a confidence each. A field is null when the reader is unsure; the customer confirms or edits everything next."""
    if who != case_id:
        raise HTTPException(404, "Not found")
    case = _case(case_id)
    if case.state not in (CaseState.DRAFT, CaseState.CAPTURING, CaseState.RESHOOT_REQUIRED):
        raise HTTPException(409, "This inspection has already been submitted.")
    if (case.rc or {}).get("reads", 0) >= 12:
        raise HTTPException(429, "Too many tries. Please type the details in.")
    raws = {}
    for side, up in (("front", front), ("back", back)):
        if up is None:
            continue
        data = up.file.read(MAX_RC_IMAGE + 1)
        if len(data) > MAX_RC_IMAGE:
            raise HTTPException(413, "Photo too large")
        if data:
            raws[side] = _clean_rc_image(data)
    if "front" not in raws:
        raise HTTPException(400, "The front of the RC is needed.")
    from . import identity_ocr
    try:
        read = identity_ocr.read_rc(raws["front"], raws.get("back"))
    except Exception:
        logging.getLogger(__name__).exception("RC read failed")   # never log the image or any field
        read = {"fields": {}, "chassis_last6": None, "chassis_masked": False, "readable": False, "engine": "rapidocr-onnx (local)"}
    keys = {}
    for side, data in raws.items():
        keys[side] = f"cases/{case_id}/rc/{side}.jpg"
        storage.put(keys[side], data)
    with db.transaction():
        case = _case(case_id)
        rc = dict(case.rc or {})
        rc.update(fields=read["fields"], chassis_last6=read["chassis_last6"], chassis_masked=read["chassis_masked"], files=keys,
                  reads=int(rc.get("reads", 0)) + 1, read_at=utcnow().isoformat(), confirmed=False)
        case.rc = rc
        db.put("cases", case_id, case.model_dump(mode="json"))
    insurer.timeline_add(case_id, "RC_PHOTOS_ADDED", "Customer added photos of the RC", once=True)
    return {"fields": read["fields"], "chassis_last6": read["chassis_last6"], "chassis_masked": read["chassis_masked"], "readable": read["readable"]}


def _plate_display(n: str) -> str:
    m = re.match(r"^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{3,4})$", n)
    if m:
        return " ".join(m.groups())
    b = re.match(r"^(\d{2})(BH)(\d{4})([A-Z]{1,2})$", n)
    return " ".join(b.groups()) if b else n


class DeclareRequest(BaseModel):
    plate: str = Field(min_length=6, max_length=14)
    chassis_last6: str = Field(min_length=6, max_length=6)
    chassis_full: Optional[str] = Field(None, max_length=17)
    make: str = Field(min_length=1, max_length=40)
    model: str = Field(min_length=1, max_length=40)
    colour: Optional[str] = Field(None, max_length=20)
    fuel: Optional[str] = Field(None, max_length=12)
    year: Optional[int] = Field(None, ge=1980, le=2100)
    edited: list[str] = Field(default_factory=list, max_length=12)


@app.post("/api/cases/{case_id}/declare")
def declare_from_rc(case_id: str, body: DeclareRequest, who: str = Depends(customer_case_id)) -> dict:
    """The customer confirms (or edits) what the RC says. A self-serve case takes these as its declared vehicle. A case that came from an
    insurer keeps the insurer's data: a difference is flagged for the reviewer and never blocks the customer."""
    from . import identity_ocr
    from .engine.identity import normalize
    if who != case_id:
        raise HTTPException(404, "Not found")
    plate = normalize(body.plate) or ""
    last6 = (normalize(body.chassis_last6) or "").upper()
    if not (identity_ocr.PLATE_RE.match(plate) or identity_ocr.BH_RE.match(plate)):
        raise HTTPException(422, "That registration number doesn't look right.")
    if len(last6) != 6 or not identity_ocr.VIN_CHARS.match(last6):
        raise HTTPException(422, "The chassis number needs its last 6 characters.")
    full = (normalize(body.chassis_full) or "").upper() or None
    if full and (not identity_ocr.VIN_CHARS.match(full) or not full.endswith(last6)):
        raise HTTPException(422, "The chassis number doesn't match its last 6 characters.")
    with _finalize_lock, db.transaction():
        case = _case(case_id)
        if case.state not in (CaseState.DRAFT, CaseState.CAPTURING, CaseState.RESHOOT_REQUIRED):
            raise HTTPException(409, "This inspection has already been submitted.")
        rc = dict(case.rc or {})
        theirs = case.declared or {}
        from_insurer = bool(theirs.get("plate_declared") or theirs.get("chassis_last6")) and theirs.get("rc_source") != "RC_OCR"
        make, model = body.make.strip(), body.model.strip()
        colour = (body.colour or "").strip()
        mismatch: list[str] = []
        if from_insurer:
            if normalize(theirs.get("plate_declared")) and normalize(theirs.get("plate_declared")) != plate:
                mismatch.append("registration")
            if theirs.get("chassis_last6") and str(theirs["chassis_last6"]).upper() != last6:
                mismatch.append("chassis")
            rc.update(mismatch=mismatch, entered={"plate": plate, "chassis_last6": last6, "make": make, "model": model, "colour": colour or None, "fuel": body.fuel, "year": body.year})
        else:
            case.declared = {**theirs, "plate_declared": _plate_display(plate), "chassis_last6": last6, "chassis_full": full, "make": make, "model": model,
                             "colour": colour or None, "fuel": body.fuel, "year": body.year, "rc_source": "RC_OCR", "rc_edited": sorted(set(body.edited))}
            case.vehicle_label = " · ".join(x for x in (f"{make} {model}", colour.lower() if colour else "", str(body.year) if body.year else "") if x)
            from .insurer import _mask_plate
            case.plate_declared_masked = _mask_plate(_plate_display(plate))
        rc.update(confirmed=True, edited=sorted(set(body.edited)), confirmed_at=utcnow().isoformat())
        case.rc = rc
        db.put("cases", case_id, case.model_dump(mode="json"))
        last = _attempt(case.attempts[-1]) if case.attempts else None
        projection = customer_projection(case, last)
    if mismatch:
        insurer.timeline_add(case_id, "RC_DIFFERS", "RC details differ from the insurer record (" + ", ".join(mismatch) + "). A reviewer will look.")
    else:
        insurer.timeline_add(case_id, "RC_CONFIRMED", "Customer confirmed the vehicle details from the RC", once=True)
    return projection


@app.post("/api/cases/{case_id}/attempts")
def start_attempt(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    with _finalize_lock, db.transaction():
        if who != case_id:
            raise HTTPException(404, "Not found")
        case = _case(case_id)
        last = _attempt(case.attempts[-1]) if case.attempts else None
        if last and last.state is CaseState.CAPTURING and (utcnow() - last.created_at).total_seconds() < ATTEMPT_TTL_S:
            return _attempt_response(last)  # double tap / reload reuses the open attempt
        technical_retry = bool(last and last.decision and last.decision.workflow is Workflow.TECHNICAL_REVIEW and not last.confirmed)
        if last and case.state is not CaseState.RESHOOT_REQUIRED and last.state is not CaseState.CAPTURING and not technical_retry:
            raise HTTPException(409, "This inspection has already been submitted.")
        required: list[ShotCode] = []
        carried = None
        if last and case.state is CaseState.RESHOOT_REQUIRED and last.decision:
            proj = customer_projection(case, last)
            if not proj["full_redo"]:
                required = [ShotCode(c) for c in proj["reshoot_shots"]]
                carried = last.attempt_id
            else:
                carried = None  # lighting: fresh full walkaround
        # A connection, server or technical-review failure is never a customer failure: count only attempts the
        # customer finalised and that were not stopped for technical reasons.
        counted = 0
        for aid in case.attempts:
            prev = _attempt(aid)
            if prev.finalized_at and prev.decision and prev.decision.workflow is not Workflow.TECHNICAL_REVIEW and not prev.technical_replacement:
                counted += 1
        a = Attempt(attempt_id="a_" + uuid.uuid4().hex[:12], case_id=case_id, number=counted + 1,
                    required_shots=required, carried_from=carried)
        case.attempts.append(a.attempt_id)
        case.state = CaseState.CAPTURING
        case.revision += 1
        db.put("attempts", a.attempt_id, a.model_dump(mode="json"))
        db.put("cases", case_id, case.model_dump(mode="json"))
        insurer.timeline_add(case_id, "CAPTURE_STARTED", f"Customer started recording (attempt {a.number})")
        return _attempt_response(a)


def _attempt_response(a: Attempt) -> dict:
    return {"attempt_id": a.attempt_id, "nonce": _nonce(a.attempt_id), "number": a.number,
            "required_shots": [s.value for s in a.required_shots], "server_time": utcnow().isoformat()}


def _nonce(attempt_id: str) -> str:
    return auth.sign(f"nonce:{attempt_id}")[:24]


def _magic_ok(kind: str, head: bytes) -> bool:
    if kind == "recording":
        return head[4:8] == b"ftyp" or head[:4] == b"\x1a\x45\xdf\xa3"  # MP4/MOV or WebM/Matroska
    return head[:3] == b"\xff\xd8\xff" or head[:8] == b"\x89PNG\r\n\x1a\n"


# ------------------------------------------------------------- resumable uploads
CHUNK = int(os.environ.get("PS03_UPLOAD_CHUNK_BYTES", 1024 * 1024))
UPLOAD_TTL_S = lambda: int(os.environ.get("PS03_UPLOAD_TTL_S", 1800))  # noqa: E731


class UploadStart(BaseModel):
    size: int
    sha256: str
    mime_type: str


def _own_attempt(attempt_id: str, who: str) -> Attempt:
    a = _attempt(attempt_id)
    if a.case_id != who:
        raise HTTPException(404, "Not found")
    return a


def _session_view(s: dict) -> dict:
    return {"upload_id": s["upload_id"], "chunk_size": s["chunk_size"], "total_chunks": s["total_chunks"],
            "received": sorted(int(i) for i in s["received"]), "expires_at": s["expires_at"], "status": s["status"]}


def _live_session(uid: str, who: str) -> dict:
    s = db.get("uploads", uid)
    if not s or s["case_id"] != who:
        raise HTTPException(404, "Not found")
    if s["expires_at"] < time.time() and s["status"] != "complete":
        raise HTTPException(410, "Upload session expired. Start a new session; chunks already sent are kept.")
    return s


@app.post("/api/attempts/{attempt_id}/uploads")
def start_upload(attempt_id: str, body: UploadStart, who: str = Depends(customer_case_id)) -> dict:
    """Idempotent: the same file for the same attempt resumes the live session, or renews an expired one
    (keeping every chunk already confirmed)."""
    a = _own_attempt(attempt_id, who)
    if a.state is not CaseState.CAPTURING:
        raise HTTPException(409, "This attempt is already submitted.")
    if body.size < 1024 or body.size > MAX_RECORDING:
        raise HTTPException(413 if body.size > MAX_RECORDING else 422, "Recording size is not acceptable.")
    if len(body.sha256) != 64:
        raise HTTPException(422, "sha256 must be a hex digest")
    total = -(-body.size // CHUNK)
    with _finalize_lock:
        previous = [s for s in db.list("uploads") if s["attempt_id"] == attempt_id and s["sha256"] == body.sha256 and s["size"] == body.size]
        live = [s for s in previous if s["expires_at"] >= time.time() or s["status"] == "complete"]
        if live:
            s = live[-1]
            s["expires_at"] = time.time() + UPLOAD_TTL_S()
            db.put("uploads", s["upload_id"], s)
            return _session_view(s)
        uid = "u_" + uuid.uuid4().hex[:12]
        inherited = {}
        for old in previous:  # renew: move confirmed chunks of the expired session into the new one
            for idx, h in old["received"].items():
                src, dst = storage.path(f"uploads/{old['upload_id']}/{idx}"), storage.path(f"uploads/{uid}/{idx}")
                if src.exists():
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    src.replace(dst)
                    inherited[idx] = h
        s = {"upload_id": uid, "attempt_id": attempt_id, "case_id": who, "size": body.size, "sha256": body.sha256,
             "mime_type": body.mime_type, "chunk_size": CHUNK, "total_chunks": total, "received": inherited,
             "expires_at": time.time() + UPLOAD_TTL_S(), "status": "open"}
        db.put("uploads", uid, s)
        return _session_view(s)


@app.get("/api/uploads/{upload_id}")
def upload_status(upload_id: str, who: str = Depends(customer_case_id)) -> dict:
    return _session_view(_live_session(upload_id, who))


@app.put("/api/uploads/{upload_id}/chunks/{index}")
async def put_chunk(upload_id: str, index: int, request: Request, x_chunk_sha256: Optional[str] = Header(None),
                    who: str = Depends(customer_case_id)) -> dict:
    s = _live_session(upload_id, who)
    if s["status"] == "complete":
        return _session_view(s)
    if not 0 <= index < s["total_chunks"]:
        raise HTTPException(422, "Chunk index out of range")
    data = await request.body()
    expect = s["chunk_size"] if index < s["total_chunks"] - 1 else s["size"] - s["chunk_size"] * (s["total_chunks"] - 1)
    if len(data) != expect:
        raise HTTPException(422, f"Chunk {index} must be {expect} bytes")
    h = hashlib.sha256(data).hexdigest()
    if x_chunk_sha256 and x_chunk_sha256.lower() != h:
        raise HTTPException(422, "Chunk hash mismatch. Send it again.")
    with _finalize_lock:
        s = _live_session(upload_id, who)
        prior = s["received"].get(str(index))
        if prior and prior != h:
            raise HTTPException(409, "Chunk already received with different content")
        if not prior:
            storage.put(f"uploads/{upload_id}/{index}", data)
            s["received"][str(index)] = h
        s["expires_at"] = time.time() + UPLOAD_TTL_S()
        db.put("uploads", upload_id, s)
    return _session_view(s)


@app.post("/api/uploads/{upload_id}/complete")
def complete_upload(upload_id: str, who: str = Depends(customer_case_id)) -> dict:
    with _finalize_lock:
        s = _live_session(upload_id, who)
        if s["status"] == "complete":
            return {**_session_view(s), "media_id": s["media_id"]}
        missing = [i for i in range(s["total_chunks"]) if str(i) not in s["received"]]
        if missing:
            raise HTTPException(409, f"Missing chunks: {missing[:20]}")
        media_id = "m_" + uuid.uuid4().hex[:12]
        key = f"{s['attempt_id']}/recording/{media_id}"
        dst = storage.path(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        h = hashlib.sha256()
        with dst.open("wb") as out:
            for i in range(s["total_chunks"]):
                chunk = storage.path(f"uploads/{upload_id}/{i}").read_bytes()
                h.update(chunk)
                out.write(chunk)
        if h.hexdigest() != s["sha256"] or dst.stat().st_size != s["size"]:
            dst.unlink(missing_ok=True)
            raise HTTPException(422, "The assembled file does not match its checksum. Upload it again.")
        if not _magic_ok("recording", dst.read_bytes()[:16]):
            dst.unlink(missing_ok=True)
            raise HTTPException(415, "Unsupported or corrupt recording")
        db.put("media", media_id, MediaAsset(media_id=media_id, attempt_id=s["attempt_id"], kind="recording",
                                             content_type=s["mime_type"].split(";")[0], size_bytes=s["size"], sha256=s["sha256"],
                                             storage_key=key).model_dump(mode="json"))
        s.update(status="complete", media_id=media_id)
        db.put("uploads", upload_id, s)
        for i in range(s["total_chunks"]):
            storage.path(f"uploads/{upload_id}/{i}").unlink(missing_ok=True)
        return {**_session_view(s), "media_id": media_id}


@app.post("/api/attempts/{attempt_id}/finalize")
async def finalize(
    request: Request,
    background: BackgroundTasks,
    attempt_id: str,
    manifest: str = Form(...),
    recording: Optional[UploadFile] = File(default=None),
    upload_id: Optional[str] = Form(default=None),
    frames: list[UploadFile] = File(default=[]),
    who: str = Depends(customer_case_id),
) -> dict:
    a = _attempt(attempt_id)
    if a.case_id != who:
        raise HTTPException(404, "Not found")
    case = _case(a.case_id)
    if case.declared.get("preview_only"):
        raise HTTPException(409, "Camera tests cannot be submitted as insurance inspections.")
    with _finalize_lock:  # one finalize at a time; replays return the stored result
        a = _attempt(attempt_id)
        if a.state is not CaseState.CAPTURING:
            return {"idempotent_replay": True, **customer_projection(case, a)}
        try:
            man = CaptureManifest(**json.loads(manifest))
        except (ValidationError, ValueError, TypeError) as exc:
            raise HTTPException(422, f"Invalid manifest: {str(exc)[:300]}")
        if man.case_id != a.case_id or man.attempt_id != a.attempt_id or man.nonce != _nonce(a.attempt_id):
            raise HTTPException(409, "This recording does not belong to the current attempt.")
        if (utcnow() - a.created_at).total_seconds() > ATTEMPT_TTL_S:
            raise HTTPException(409, "This attempt has expired. Start the inspection again.")
        if len(frames) > MAX_FRAMES:
            raise HTTPException(413, "Too many frames")
        covered = {m.shot_code for m in man.marks}
        if a.required_shots and not set(a.required_shots) <= covered:
            raise HTTPException(422, "This re-shoot needs: " + ", ".join(s.value for s in a.required_shots if s not in covered))
        codes = [m.shot_code for m in man.marks]
        if len(codes) != len(set(codes)):
            raise HTTPException(422, "Each shot may be marked once per recording")
        for m in man.marks:
            if m.capture_offset_ms > man.recording_duration_ms + 2000 or m.start_offset_ms > m.capture_offset_ms + 1:
                raise HTTPException(422, f"Impossible time reference for {m.shot_code.value}")

        # --- recording: either a resumable upload session or a single file ---
        if upload_id:
            sess = db.get("uploads", upload_id)
            if not sess or sess["attempt_id"] != attempt_id or sess.get("status") != "complete":
                raise HTTPException(409, "The upload is not complete. Resume it and try again.")
            media_id, sha = sess["media_id"], sess["sha256"]
        elif recording is not None:
            head = await recording.read(16)
            if not _magic_ok("recording", head):
                raise HTTPException(415, "Unsupported or corrupt recording")
            await recording.seek(0)
            media_id = "m_" + uuid.uuid4().hex[:12]
            try:
                sha, size = storage.put_stream(f"{attempt_id}/recording/{media_id}", recording.file, MAX_RECORDING)
            except ValueError:
                raise HTTPException(413, "Recording too large")
            if size < 1024:
                raise HTTPException(422, "Recording is empty")
            db.put("media", media_id, MediaAsset(media_id=media_id, attempt_id=attempt_id, kind="recording",
                                                 content_type=man.mime_type.split(";")[0], size_bytes=size, sha256=sha,
                                                 storage_key=f"{attempt_id}/recording/{media_id}").model_dump(mode="json"))
        else:
            raise HTTPException(422, "A recording or an upload_id is required.")
        a.recording_media_id = media_id
        a.upload_id = upload_id

        # --- frames (named by frame_id) ---
        wanted = {m.frame_id for m in man.marks if m.frame_id}
        got: set[str] = set()
        for up in frames:
            fid = (up.filename or "").rsplit(".", 1)[0]
            if fid not in wanted or fid in got:
                raise HTTPException(422, f"Unexpected frame {fid[:40]!r}")
            head = await up.read(16)
            if not _magic_ok("frame", head):
                raise HTTPException(415, "Unsupported frame image")
            await up.seek(0)
            fmid = "m_" + uuid.uuid4().hex[:12]
            try:
                fsha, fsize = storage.put_stream(f"{attempt_id}/frames/{fid}", up.file, MAX_FRAME)
            except ValueError:
                raise HTTPException(413, "Frame too large")
            db.put("media", fmid, MediaAsset(media_id=fmid, attempt_id=attempt_id, kind="frame",
                                             content_type="image/png" if head[:4] == b"\x89PNG" else "image/jpeg",
                                             size_bytes=fsize, sha256=fsha, storage_key=f"{attempt_id}/frames/{fid}").model_dump(mode="json"))
            a.frame_media_ids[fid] = fmid
            got.add(fid)
        if got != wanted:
            raise HTTPException(422, "Every marked shot needs its frame")

        a.manifest = man
        a.state = CaseState.ANALYZING
        db.put("attempts", attempt_id, a.model_dump(mode="json"))

        case.state = CaseState.ANALYZING
        case.revision += 1
        db.put("cases", case.case_id, case.model_dump(mode="json"))
        a.audit.append({"at": utcnow().isoformat(), "event": "FINALIZED_UPLOAD", "recording_sha256": sha,
                        "request_ua": (request.headers.get("user-agent") or "")[:300], "via": "resumable_upload" if upload_id else "single_file"})
        db.put("attempts", attempt_id, a.model_dump(mode="json"))
        insurer.timeline_add(a.case_id, "UPLOAD_COMPLETE", f"Recording and 12-shot manifest received (attempt {a.number})")
        jobs.enqueue(db, attempt_id)
        background.add_task(_run_analysis_job, attempt_id)
        return customer_projection(case, a)


def _run_analysis_job(attempt_id: str) -> None:
    jobs.run(db, attempt_id, lambda: _process_safely(attempt_id))
    job = db.get("analysis_jobs", attempt_id)
    if job and job["status"] == "exhausted" and _attempt(attempt_id).state is CaseState.ANALYZING:
        _technical_failure(attempt_id, "RETRY_LIMIT")


def _process_safely(attempt_id: str) -> None:
    """A processing crash is a technical failure: staff review, never a customer re-shoot or an approval."""
    try:
        process_attempt(attempt_id, db, storage, _seed_for)
    except Exception as exc:  # noqa: BLE001
        _technical_failure(attempt_id, type(exc).__name__)


def _technical_failure(attempt_id: str, error: str) -> None:
    with db.transaction():
        from .engine.decision import decide
        from .schemas import CaptureObservations, CaseContext, IdentityObservations, Observations
        a = _attempt(attempt_id)
        seed = _seed_for(a.case_id)
        a.decision = decide(Observations(context=CaseContext(case_id=a.case_id), capture=CaptureObservations(),
                                         identity=IdentityObservations(checked=False, plate_declared=seed["plate_declared"], chassis_declared=seed["chassis_last6"]),
                                         integrity_failure=f"PROCESSING_ERROR:{error}"))
        a.state = CaseState.REVIEW_PENDING
        a.finalized_at = utcnow()
        a.audit.append({"at": utcnow().isoformat(), "event": "PROCESSING_ERROR", "error": error})
        case = _case(a.case_id)
        if not case.attempts or case.attempts[-1] != attempt_id:
            db.put("attempts", attempt_id, a.model_dump(mode="json"))
            return
        case.state = CaseState.REVIEW_PENDING
        case.revision += 1
        db.put("attempts", attempt_id, a.model_dump(mode="json"))
        db.put("cases", case.case_id, case.model_dump(mode="json"))


def _seed_for(case_id: str) -> dict:
    c = db.get("cases", case_id)
    if c and c.get("declared"):
        d = c["declared"]
        return {"plate_declared": d["plate_declared"], "chassis_last6": d["chassis_last6"], "idv_inr": d.get("idv_inr")}
    s = SEEDS.get(case_id)
    if not s:
        raise HTTPException(404, "Not found")
    return {"plate_declared": s["plate_declared"], "chassis_last6": s["chassis_last6"], "idv_inr": s["idv_inr"]}


@app.post("/api/demo/scan-session")
def demo_scan_session(exterior_only: bool = False) -> dict:
    """Isolated real-camera/model testing, never a policy inspection or reset of a seeded case."""
    if not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    cid = "preview-" + uuid.uuid4().hex[:16]
    case = Case(case_id=cid, invite_code=uuid.uuid4().hex, vehicle_label="Camera test · no policy",
                plate_declared_masked="Not linked to a policy", seeded=False, declared={"preview_only": True})
    db.put("cases", cid, case.model_dump(mode="json"))
    a = start_attempt(cid, cid)
    if exterior_only:
        attempt = _attempt(a["attempt_id"])
        attempt.required_shots = [code for code in ShotCode if code not in (ShotCode.CHASSIS_NUMBER, ShotCode.ENGINE_BAY, ShotCode.ODOMETER, ShotCode.ROOF_AND_GLASS)]
        db.put("attempts", attempt.attempt_id, attempt.model_dump(mode="json"))
    return {"token": auth.make_case_token(cid), "attempt_id": a["attempt_id"], "preview_only": True,
            "required_shots": [str(code) for code in (_attempt(a["attempt_id"]).required_shots or list(ShotCode))], "model_test": exterior_only}


EXTERIOR_ONLY_SKIPS = (ShotCode.CHASSIS_NUMBER, ShotCode.ENGINE_BAY, ShotCode.ODOMETER, ShotCode.ROOF_AND_GLASS)


class ScopeIn(BaseModel):
    exterior_only: bool


@app.post("/api/demo/attempts/{attempt_id}/scope")
def demo_scope(attempt_id: str, body: ScopeIn, who: str = Depends(customer_case_id)) -> dict:
    """Demo mode only: test the damage model without opening the engine bay. Records the eight exterior views and treats roof/glass, chassis, engine bay and odometer
    as left out on purpose (not missing). Turn it off for a full inspection. Never available outside demo mode."""
    if not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    with _finalize_lock, db.transaction():
        a = _attempt(attempt_id)
        if a.case_id != who:
            raise HTTPException(404, "Not found")
        if a.state is not CaseState.CAPTURING or a.carried_from:
            raise HTTPException(409, "The scope can only be changed while the first recording is open.")
        a.required_shots = [c for c in ShotCode if c not in EXTERIOR_ONLY_SKIPS] if body.exterior_only else []
        db.put("attempts", attempt_id, a.model_dump(mode="json"))
    return {"exterior_only": body.exterior_only, "required_shots": [c.value for c in a.required_shots]}


@app.post("/api/demo/case/{case_id}/reset")
def demo_reset(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """Demo mode only: lets a tester start a finished inspection again. Past attempts stay on disk; the case just starts over."""
    if who != case_id or not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    case = _case(case_id)
    case.state = CaseState.DRAFT
    case.attempts = []
    case.rc = {}   # the demo starts at the RC photo every time
    db.put("cases", case_id, case.model_dump(mode="json"))
    insurer.timeline_add(case_id, "RESTARTED", "Demo: inspection started over")
    return customer_projection(case, None)


@app.post("/api/demo/case/{case_id}/send-scan")
def demo_send_scan(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """Demo mode only: the /demo 3D scan's Submit. Puts its (simulated) marks in the review queue as a new case and returns
    a token for that case, so the same screen can follow the reviewer's decision."""
    if who != case_id or not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    from . import demo_review
    new_id = demo_review.submit_scan(db, storage, _case(case_id))
    return {"case_id": new_id, "token": auth.make_case_token(new_id)}


@app.get("/api/demo/case/{case_id}/declared")
def demo_declared(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """Demo mode only: lets the camera-less simulation draw the declared plate and chassis on its synthetic stream."""
    if who != case_id or not insurer.demo_mode():
        raise HTTPException(404, "Not found")
    s = _seed_for(case_id)
    return {"plate": s["plate_declared"], "chassis_last6": s["chassis_last6"]}


PANEL_LABEL = {"FRONT_BUMPER": "front bumper", "BONNET": "bonnet", "HEADLAMPS": "headlights", "WINDSHIELD": "windscreen", "ROOF": "roof",
               "LEFT_FRONT_DOOR": "left front door", "LEFT_REAR_DOOR": "left rear door", "RIGHT_FRONT_DOOR": "right front door",
               "RIGHT_REAR_DOOR": "right rear door", "REAR_BUMPER": "rear bumper", "BOOT_TAILGATE": "boot", "TAIL_LAMPS": "tail lights"}
KIND_LABEL = {"dent": "Possible dent", "scratch": "Possible scratch", "crack": "Possible crack", "shattered_glass": "Possible glass damage",
              "broken_lamp": "Possible lamp damage", "flat_tire": "Possible flat tyre"}


class PhotoVerdict(BaseModel):
    ok: bool
    issues: list[dict]
    reading: Optional[str] = None


@app.post("/api/cases/{case_id}/check-photo")
async def check_photo(case_id: str, shot_code: str = Form(...), image: UploadFile = File(...), who: str = Depends(customer_case_id)) -> PhotoVerdict:
    """Is THIS photo what we asked for? Local checks only (nothing leaves the machine): picture quality, then the text a shot is
    supposed to show (odometer digits, chassis plate, number plate, or a readable document). The customer only hears what to fix,
    never whether a plate or chassis matches the policy: that goes to a person."""
    if who != case_id:
        raise HTTPException(404, "Not found")
    data = await image.read()
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, "Photo too large")
    from . import identity_ocr
    from .checks import frame_metrics
    try:
        m = frame_metrics(data)
    except Exception:
        raise HTTPException(400, "That doesn't look like a photo")
    th = thresholds().frame
    issues: list[dict] = []
    reading: Optional[str] = None
    if m["luma"] < th.get("luma_dark", 0.18):
        issues.append({"code": "DARK", "text": "It's too dark. Move into open daylight."})
    elif m["sharpness"] < th.get("laplacian_var_blurry", 25.0):
        issues.append({"code": "BLURRY", "text": "It isn't sharp. Hold the phone still and let it focus."})
    if not issues:
        try:
            if shot_code == "ODOMETER":
                r = identity_ocr.read_odometer(data)
                if not r["readable"]:
                    issues.append({"code": "ODOMETER_UNREADABLE", "text": "I can't read the kilometres. Come closer to the dial and tilt the phone so there is no reflection."})
                else:
                    reading = r["text"]
            elif shot_code == "CHASSIS_NUMBER":
                r = identity_ocr.read_chassis_last6(data)
                if not r.get("readable"):
                    issues.append({"code": "CHASSIS_UNREADABLE", "text": "I can't read the chassis number. Come closer and keep the engraved number sharp."})
                else:
                    # The customer is never told whether it matches. A person sees it: every readable live reading is kept, matching or not.
                    declared = str((_case(case_id).declared or {}).get("chassis_last6") or "").upper()
                    read6 = str(r.get("text") or "").upper()
                    if declared and read6:
                        old = db.get("chassis_live_reads", case_id) or {"case_id": case_id, "reads": []}
                        old["reads"] = (old["reads"] + [{"read_last6": read6, "matches_declared": read6 == declared, "at": time.time()}])[-30:]
                        db.put("chassis_live_reads", case_id, old)
            elif shot_code in ("FRONT", "REAR"):
                r = identity_ocr.read_plate(data)
                if not r.get("readable"):
                    issues.append({"code": "PLATE_UNREADABLE", "text": "I can't read the number plate. Make sure the whole plate is in view and sharp."})
            elif shot_code == "DOCUMENT":
                lines = [t for t, c in identity_ocr._lines(data) if c >= 0.6 and len(t.strip()) >= 3]
                if len(lines) < 6:
                    issues.append({"code": "DOCUMENT_UNREADABLE", "text": "I can't read the paper. Hold it flat, fill the frame, and avoid glare."})
        except Exception:
            logging.getLogger(__name__).exception("photo text check failed")   # an OCR hiccup must never block the customer
    return PhotoVerdict(ok=not issues, issues=issues, reading=reading)


from .scan_jobs import router as scan_router
section_router = scan_router(db, storage, customer_case_id, _attempt, check_photo)
app.include_router(section_router)

from .evidence_review import router as evidence_review_router
app.include_router(evidence_review_router(db, _attempt, _case, reviewer_only, _finalize_lock))


@app.get("/api/review/readiness", dependencies=[Depends(reviewer_only)])
def deployment_readiness():
    from .runtime import readiness
    return readiness()


@app.get("/api/review/operations", dependencies=[Depends(reviewer_only)])
def operations_summary():
    from .operations import summary
    return summary(db)


# SQLite-backed records survive local restarts. Leases recover interrupted work without
# trusting a browser poll to keep the queue alive. This service is a single-host worker.
from contextlib import asynccontextmanager


@asynccontextmanager
async def lifespan(_app):
    from .runtime import validate_startup
    validate_startup()
    stop = threading.Event()

    def recover():
        while not stop.is_set():
            try:
                section_router.recover_jobs()
                for row in db.list("attempts"):
                    if row["state"] == CaseState.ANALYZING.value:
                        jobs.enqueue(db, row["attempt_id"])
                        _run_analysis_job(row["attempt_id"])
                from .notifications import drain
                drain(db)
            except Exception:
                logging.getLogger(__name__).exception("Job recovery failed; saved evidence remains available")
            stop.wait(10)
    worker = threading.Thread(target=recover, name="inspection-recovery", daemon=True)
    worker.start()
    yield
    stop.set()
    worker.join(timeout=2)


app.router.lifespan_context = lifespan


@app.get("/api/cases/{case_id}/car-photo")
def case_car_photo(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """A real photo of this customer's car model (any make and model). Empty if none could be found: the app then shows a typical car."""
    if who != case_id:
        raise HTTPException(404, "Not found")
    from . import car_photos
    case = _case(case_id)
    return car_photos.lookup(case.vehicle_label, car_info(case).get("year"))


@app.get("/api/car-photos/{slug}.{ext}")
def car_photo_file(slug: str, ext: str):
    from . import car_photos
    if not re.fullmatch(r"[a-z0-9-]{1,60}", slug):
        raise HTTPException(404, "Not found")
    if ext not in ("jpg", "webp"):
        raise HTTPException(404, "Not found")
    f = car_photos.cache_dir() / f"{slug}.{ext}"
    if not f.is_file():
        raise HTTPException(404, "Not found")
    return FileResponse(f, media_type="image/webp" if ext == "webp" else "image/jpeg", headers={"Cache-Control": "public, max-age=604800"})


@app.get("/api/cases/{case_id}/report")
def case_report(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """What the customer may see after analysis: which angles are fine or need a retake, and anything we noticed, each with the
    customer's OWN photo. Everything here is provisional until a person confirms. Escalated cases return nothing extra."""
    if who != case_id:
        raise HTTPException(404, "Not found")
    case = _case(case_id)
    last = _attempt(case.attempts[-1]) if case.attempts else None
    proj = customer_projection(case, last)
    out = {"state": proj["state"], "shots": {}, "noticed": [], "views": [], "car": proj["car"]}
    if not last or not last.decision or last.state in (CaseState.CAPTURING, CaseState.ANALYZING):
        return out
    retake = set(proj["reshoot_shots"])
    out["shots"] = {s.value: ("retake" if s.value in retake else "ok") for s in ShotCode}
    # the customer's own photos round the car, in walking order, for the 360 view (never a retake angle)
    views = []
    for code in ("FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45"):
        if code in retake:
            continue
        src = _attempt(last.carried_shots[code]) if code in last.carried_shots else last
        mk = next((m for m in src.manifest.marks if m.shot_code.value == code and m.method != "skipped" and m.frame_id in src.frame_media_ids), None) if src.manifest else None
        if mk:
            views.append({"shot": code, "attempt_id": src.attempt_id, "frame_id": mk.frame_id})
    out["views"] = views
    escalated = last.decision.workflow in (Workflow.FRAUD_DESK, Workflow.SURVEYOR, Workflow.TECHNICAL_REVIEW, Workflow.IDENTITY_REVIEW)
    if escalated or os.environ.get("PS03_CUSTOMER_FINDINGS", "1") != "1":
        if escalated:
            out["shots"] = {s.value: "ok" for s in ShotCode}   # nothing that hints at why a person is involved
        return out
    seen: set[tuple] = set()

    def add(title: str, where: str, ev, demo: bool) -> None:
        key = (title, ev.shot_code.value)
        if key in seen or ev.shot_code.value in retake:
            return
        seen.add(key)
        out["noticed"].append({"title": title, "where": where, "shot": ev.shot_code.value, "attempt_id": ev.attempt_id, "frame_id": ev.frame_id,
                               "box": ev.bbox.model_dump() if ev.bbox else None, "demo_sample": demo})

    for f in last.findings:
        if f.state in (ObservationState.DENT_FOUND, ObservationState.POSSIBLE_DENT, ObservationState.DAMAGE_FOUND, ObservationState.POSSIBLE_DAMAGE) and f.evidence:
            add(KIND_LABEL.get((f.damage_type.value if f.damage_type else "DENT").lower(), "Something to check"), PANEL_LABEL.get(f.panel.value, f.panel.value.lower()), f.evidence[0], f.provenance is Provenance.FIXTURE)
    if last.panelpilot:
        for d in last.panelpilot.detections:
            if d.confidence >= float(os.environ.get("PS03_CUSTOMER_MIN_SCORE", "0.4")):
                add(KIND_LABEL.get(d.damage_type, "Something to check"), shot_titles().get(d.evidence.shot_code.value, "").lower(), d.evidence, False)
    out["noticed"] = out["noticed"][:8]
    return out


class AskBody(BaseModel):
    question: str = Field(min_length=1, max_length=300)


@app.get("/api/cases/{case_id}/summary")
def case_summary(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    """A plain-language summary of what the check noticed. Written from the same facts the customer already sees; never decides anything."""
    from . import genai
    if who != case_id:
        raise HTTPException(404, "Not found")
    return genai.summarize(genai.facts_from_report(case_report(case_id, who)))


@app.post("/api/cases/{case_id}/ask")
def case_ask(case_id: str, body: AskBody, who: str = Depends(customer_case_id)) -> dict:
    """The claim assistant: explains findings and next steps from the same facts. It cannot decide, price or approve a claim."""
    from . import genai
    if who != case_id:
        raise HTTPException(404, "Not found")
    if not genai.allow(case_id):
        raise HTTPException(429, "Too many questions for now. Please try again later.")
    return genai.answer(body.question, genai.facts_from_report(case_report(case_id, who)))


@app.get("/api/cases/{case_id}/attempts/{attempt_id}/frames/{frame_id}")
def own_frame(case_id: str, attempt_id: str, frame_id: str, who: str = Depends(customer_case_id)):
    """A customer may view the stills they took themselves. Never the recording, never another case."""
    if who != case_id:
        raise HTTPException(404, "Not found")
    a = _attempt(attempt_id)
    if a.case_id != case_id or frame_id not in a.frame_media_ids:
        raise HTTPException(404, "Not found")
    m = db.get("media", a.frame_media_ids[frame_id])
    if not m or m["kind"] != "frame":
        raise HTTPException(404, "Not found")
    return FileResponse(storage.path(m["storage_key"]), media_type=m["content_type"], headers={"Cache-Control": "private, no-store"})


@app.get("/api/cases/{case_id}/status")
def case_status(case_id: str, who: str = Depends(customer_case_id)) -> dict:
    if who != case_id:
        raise HTTPException(404, "Not found")
    case = _case(case_id)
    last = _attempt(case.attempts[-1]) if case.attempts else None
    return customer_projection(case, last)


# -------------------------------------------------------------------- staff sign-in
class StaffLogin(BaseModel):
    email: str
    password: str


@app.post("/api/auth/staff-login")
def staff_login(body: StaffLogin) -> dict:
    acc = staff_accounts.login(db, body.email, body.password)
    if not acc:
        raise HTTPException(401, "Wrong email or password")
    return {"token": auth.make_staff_token(acc["email"], acc["role"]), "role": acc["role"], "name": acc["name"], "email": acc["email"]}


def _open_reviewer() -> bool:
    """Demo only: the reviewer desk opens without a password. On by default on a dev machine; on a hosted demo it needs
    PS03_OPEN_REVIEWER=1 AND demo mode (never in production). Anyone with the link can then act as a reviewer."""
    if os.environ.get("PS03_ENV", "dev") not in ("dev", "test", "staging") or not insurer.demo_mode():
        return False
    default = "1" if os.environ.get("PS03_ENV", "dev") in ("dev", "test") else "0"
    return os.environ.get("PS03_OPEN_REVIEWER", default) == "1"


@app.get("/api/auth/staff-open")
def staff_open(role: str = "reviewer") -> dict:
    if not _open_reviewer():
        raise HTTPException(404, "Not found")
    role = "fraud_desk" if role in ("fraud", "fraud_desk") else "reviewer"
    name = "Demo fraud desk" if role == "fraud_desk" else "Demo reviewer"
    return {"token": auth.make_staff_token("open-demo@local", role), "role": role, "name": name, "email": "open-demo@local"}


@app.get("/api/auth/staff-demo")
def staff_demo() -> dict:
    """Demo sign-in details, shown only on a development machine."""
    if os.environ.get("PS03_ENV", "dev") not in ("dev", "test"):
        raise HTTPException(404, "Not found")
    return {"accounts": [{"email": e, "name": n, "role": r} for e, n, r in staff_accounts.DEMO], "password": staff_accounts.DEMO_PASSWORD}


# -------------------------------------------------------------------- reviewer API
@app.get("/api/review/whoami")
def whoami(role: str = Depends(reviewer_only)) -> dict:
    return {"role": role}


@app.get("/api/review/cases", dependencies=[Depends(reviewer_only)])
def review_cases() -> list[dict]:
    out = []
    for c in db.list("cases"):
        case = Case(**c)
        linked = db.get("attempts", case.attempts[-1]) if case.attempts else None
        last = Attempt(**linked) if linked else None
        missing_link = bool(case.attempts and not linked)
        out.append({
            "case_id": case.case_id, "vehicle": case.vehicle_label, "state": case.state.value, "revision": case.revision,
            "plate": (case.declared or {}).get("plate_declared") or SEEDS.get(case.case_id, {}).get("plate_declared") or case.plate_declared_masked,   # staff see the car number the policy declares
            "attempt_id": last.attempt_id if last else None,
            "recommendation": last.decision.recommendation.value if last and last.decision and last.decision.recommendation else None,
            "workflow": Workflow.TECHNICAL_REVIEW.value if missing_link else last.decision.workflow.value if last and last.decision else None,
            "record_issue": "Linked inspection record is unavailable; technical recovery is required." if missing_link else None,
            "inference_status": last.inference_status if last else None,
            "confirmed_label": (last.confirmed or {}).get("label") if last else None,
            "finalized_at": last.finalized_at.isoformat() if last and last.finalized_at else None,
            "attempts": len(case.attempts),
        })
    out.sort(key=lambda r: r["finalized_at"] or "", reverse=True)   # newest submission first; cases not yet sent come last
    return out


def _case_rows() -> list[tuple[Case, Optional[Attempt]]]:
    rows = []
    for c in db.list("cases"):
        case = Case(**c)
        linked = db.get("attempts", case.attempts[-1]) if case.attempts else None
        rows.append((case, Attempt(**linked) if linked else None))
    return rows


@app.get("/api/review/analytics", dependencies=[Depends(reviewer_only)])
def review_analytics() -> dict:
    """Aggregates for the reviewer dashboard. Counts only: no fraud evidence, no personal data."""
    from collections import Counter
    rows = _case_rows()
    states, recs, workflows, human, infer = Counter(), Counter(), Counter(), Counter(), Counter()
    damage, panels, reasons, daily, sev = Counter(), Counter(), Counter(), Counter(), Counter()
    usable = total_views = 0
    confs: list[float] = []
    turnaround: list[float] = []
    processed = waiting = 0
    for case, a in rows:
        states[case.state.value] += 1
        if not a:
            continue
        processed += 1
        infer[a.inference_status] += 1
        if a.decision:
            recs[a.decision.recommendation.value if a.decision.recommendation else "NONE"] += 1
            workflows[a.decision.workflow.value] += 1
            if a.decision.workflow is not Workflow.NONE and not a.confirmed:
                waiting += 1
            if a.decision.workflow is not Workflow.FRAUD_DESK:
                for r in a.decision.reasons:
                    reasons[r.split(":")[-1].replace("_", " ").lower()] += 1
        if a.confirmed:
            human[a.confirmed.get("label", "?")] += 1
        for f in a.findings:
            if f.state.value in ("DENT_FOUND", "DAMAGE_FOUND", "POSSIBLE_DAMAGE", "POSSIBLE_DENT"):
                damage[f.damage_type.value if f.damage_type else "DENT"] += 1
                panels[f.panel.value] += 1
            if f.severity_proposal:
                sev[str(f.severity_proposal)] += 1
            if f.confidence is not None:
                confs.append(f.confidence)
        for chk in a.shot_checks.values():
            total_views += 1
            usable += 1 if chk.get("usable") else 0
        if a.finalized_at:
            daily[a.finalized_at.date().isoformat()] += 1
            turnaround.append((a.finalized_at - a.created_at).total_seconds())
    pretty = lambda c: [{"key": k, "count": v} for k, v in c.most_common()]
    return {
        "totals": {"cases": len(rows), "processed": processed, "waiting": waiting, "human_decided": sum(human.values()), "damage_findings": sum(damage.values())},
        "states": pretty(states), "recommendations": pretty(recs), "workflows": pretty(workflows), "human_decisions": pretty(human),
        "inference": pretty(infer), "damage_types": pretty(damage), "panels": pretty(panels)[:8], "reasons": pretty(reasons)[:8], "severity": pretty(sev),
        "view_quality": {"usable": usable, "total": total_views},
        "avg_confidence": round(sum(confs) / len(confs), 3) if confs else None,
        "avg_processing_seconds": round(sum(turnaround) / len(turnaround), 1) if turnaround else None,
        "daily": [{"day": d, "count": n} for d, n in sorted(daily.items())][-14:],
    }


@app.get("/api/review/cases/{case_id}/details")
def review_case_details(case_id: str, role: str = Depends(reviewer_only)) -> dict:
    """Car details and the whole pipeline for one case, as ordered stages with what each one found."""
    case = _case(case_id)
    a = _attempt(case.attempts[-1]) if case.attempts else None
    restricted = bool(a and a.decision and a.decision.workflow is Workflow.FRAUD_DESK and role != "fraud_desk")
    decl, rc = case.declared or {}, case.rc or {}
    rcf = rc.get("fields") or {}
    car = {
        "vehicle": case.vehicle_label, "plate": decl.get("plate_declared") or SEEDS.get(case.case_id, {}).get("plate_declared") or case.plate_declared_masked,
        "make": decl.get("make"), "model": decl.get("model"), "colour": decl.get("colour"), "year": decl.get("year"),
        "chassis_last6": decl.get("chassis_last6") or rc.get("chassis_last6"), "idv_inr": decl.get("idv_inr"),
        "policy_no": case.policy_no, "customer": case.customer_name, "mobile": case.mobile_masked, "trigger": case.trigger,
        "created_at": case.created_at.isoformat(),
        "rc_fields": {k: (v.get("value") if isinstance(v, dict) else v) for k, v in rcf.items() if not (isinstance(v, dict) and v.get("masked"))},
    }
    st: list[dict] = []

    def stage(key, title, status, detail, items=None):
        st.append({"key": key, "title": title, "status": status, "detail": detail, "items": [str(i) for i in (items or []) if i]})

    stage("invite", "Inspection requested", "done", f"Via {case.trigger or 'self-serve'} · {case.created_at:%d %b %Y %H:%M}")
    stage("rc", "Registration certificate (RC) read", "done" if (rcf or rc.get("confirmed")) else "skipped",
          "RC photo read and confirmed by the customer" if rc.get("confirmed") else "RC read, awaiting confirmation" if rcf else "No RC step recorded",
          [f"{k.replace('_', ' ').title()}: {v}" for k, v in list(car["rc_fields"].items())[:6]])
    if not a:
        stage("capture", "Capture", "pending", "The customer has not recorded the car yet")
        return {"case_id": case_id, "car": car, "stages": st, "restricted": False}
    checks = list(a.shot_checks.values())
    good = [c for c in checks if c.get("usable")]
    stage("capture", "Capture", "done" if checks else "pending", f"{len(good)} of {len(checks)} views usable · attempt {a.number}",
          [f"{str(c.get('shot', '')).replace('_', ' ').title()}: {'usable' if c.get('usable') else 'needs retake'}" for c in checks])
    ids = a.identity_reads or {}
    stage("identity", "Plate, chassis and odometer", "done" if ids else "skipped", f"{sum(1 for v in ids.values() if v.get('readable'))} of {len(ids)} read" if ids else "No reads",
          [f"{k.replace('_', ' ').title()}: {v.get('text') if v.get('readable') else 'not readable'}" for k, v in ids.items()])
    dmg = [f for f in a.findings if f.state.value not in ("NO_DENT_VISIBLE", "NO_DAMAGE_VISIBLE", "UNABLE_TO_VERIFY")]
    stage("vision", "AI damage analysis", "done" if a.inference_status in ("real", "fixture") else "pending",
          f"{len(dmg)} possible finding(s) · model result: {a.inference_status}",
          [f"{f.panel.value.replace('_', ' ').title()}: {(f.damage_type.value if f.damage_type else 'damage').replace('_', ' ').lower()}" + (f" ({round(f.confidence * 100)}% sure)" if f.confidence is not None else "") for f in dmg])
    d = a.decision
    if d and not restricted:
        stage("rules", "Rules engine", "done", f"Suggests {(d.recommendation.value if d.recommendation else 'a person decides').replace('_', ' ').title()} · workflow {d.workflow.value.replace('_', ' ').title()}",
              [r.replace("_", " ").capitalize() for r in d.reasons[:8]])
    elif d:
        stage("rules", "Rules engine", "done", "This case is with the specialist desk. Details are restricted.")
    else:
        stage("rules", "Rules engine", "pending", "Not run yet")
    if a.confirmed:
        stage("human", "Reviewer decision", "done", f"{str(a.confirmed.get('label', '')).replace('_', ' ').title()} by {a.confirmed.get('by', 'a reviewer')}", [a.confirmed.get("reason")])
    else:
        stage("human", "Reviewer decision", "current" if d and d.workflow is not Workflow.NONE else "pending", "Waiting for a person to decide" if d else "Not reached yet")
    return {"case_id": case_id, "car": car, "stages": st, "restricted": restricted, "attempt_id": a.attempt_id}


from .engine.identity import compare   # noqa: E402


def _number_reads_for_review(job: dict, case_id: str) -> dict:
    """What the OCR read from a chassis or odometer photo, next to what the policy declares, so a reviewer can check both against the photo.
    The comparison is advisory: matching does not approve and a mismatch does not reject."""
    reads = job.get("identity_reads") or []
    if not reads:
        return {}
    declared = None
    if reads[0].get("kind") == "chassis":
        case = _case(case_id)
        declared = str((case.declared or {}).get("chassis_last6") or SEEDS.get(case_id, {}).get("chassis_last6") or "").upper() or None
    out = []
    for r in reads:
        match = None
        if declared and r.get("kind") == "chassis" and r.get("readable") and r.get("text"):
            match = compare(r["text"], declared).value
        out.append({**r, "matches_declared": match})
    return {"identity_reads": out, "declared_chassis_last6": declared}


def _manual_photo_jobs(attempt_id: str) -> list[dict]:
    latest = {}
    for job in sorted(db.list("scan_jobs"), key=lambda j: j.get("created", 0)):
        if job.get("attempt_id") == attempt_id:
            latest[job["shot_code"]] = job
    return [j for j in latest.values() if j.get("capture_hints", {}).get("captureProtocol") == "manual-single-v1"]


@app.get("/api/review/attempts/{attempt_id}/scans/{job_id}/frame/{frame}")
def review_scan_photo(attempt_id: str, job_id: str, frame: int, role: str = Depends(reviewer_only)):
    a = _attempt(attempt_id)
    if a.decision and a.decision.workflow is Workflow.FRAUD_DESK and role != "fraud_desk":
        raise HTTPException(403, "Fraud-desk sign-in required for this case.")
    job = db.get("scan_jobs", job_id)
    if not job or job.get("attempt_id") != attempt_id or frame not in job.get("frames", []):
        raise HTTPException(404, "Not found")
    path = storage.path(f"section-scans/{job_id}/frame{frame}.jpg")
    if not path.is_file():
        raise HTTPException(404, "Not found")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control":"private, no-store"})


@app.get("/api/review/attempts/{attempt_id}")
def review_attempt(attempt_id: str, role: str = Depends(reviewer_only)) -> dict:
    a = _attempt(attempt_id)
    d = a.model_dump(mode="json")
    d["approval_blockers"] = assessment.approval_blockers(a) if a.inference_status == "real" or not insurer.demo_mode() else []
    if a.decision and a.decision.workflow is Workflow.FRAUD_DESK and role != "fraud_desk":
        # fraud evidence is restricted to the fraud desk
        d["decision"]["reasons"] = ["RESTRICTED_ESCALATED_CASE"]
        d["decision"]["workflow"] = "ESCALATED"
        d["decision"]["recommendation"] = None
        d["decision"]["trace"] = []
        d["decision"]["advisories"] = []
        d["restricted"] = True
    if role != "fraud_desk":  # fraud signals and timing checks are fraud-desk material
        d["fraud_signals"] = []
        d["capture_metadata"] = {}
    media = [m for m in (db.get("media", mid) for mid in [a.recording_media_id, a.playback_media_id, *a.frame_media_ids.values()] if mid) if m]
    d["media"] = [{k: m[k] for k in ("media_id", "kind", "content_type", "size_bytes", "sha256")} for m in media]
    d["manual_photo_results"] = [] if d.get("restricted") else [
        {**{k: j.get(k) for k in ("job_id", "shot_code", "status", "ai_status", "findings", "frames", "image_outcomes", "model_id")}, **_number_reads_for_review(j, a.case_id)}
        for j in _manual_photo_jobs(attempt_id)]
    d["photo_review_required"] = bool(_manual_photo_jobs(attempt_id))
    d["case_revision"] = _case(a.case_id).revision
    d["inference_label"] = (
        "FIXTURE RESPONSE: not a real model result" if a.inference_status == "fixture"
        else "REAL MODEL RESULT" if a.inference_status == "real" else a.inference_status.upper()
    )
    return d


class DecisionIn(BaseModel):
    decision: DecisionLabel
    reason: str
    expected_revision: int
    identity_verified: bool = False  # reviewer confirms plate/chassis against the frames (OCR is not wired yet)
    dismiss_fraud_flag: bool = False  # fraud desk only
    photo_findings_reviewed: bool = False


@app.post("/api/review/attempts/{attempt_id}/decision")
def record_decision(attempt_id: str, body: DecisionIn, role: str = Depends(reviewer_only), authorization: Optional[str] = Header(None)) -> dict:
    """Human decision. Compare-and-set on the case revision, reason required, role-checked, audited."""
    with _finalize_lock, db.transaction():
        a = _attempt(attempt_id)
        case = _case(a.case_id)
        if not a.decision or a.state in (CaseState.ANALYZING, CaseState.CAPTURING):
            raise HTTPException(409, "Analysis is not finished for this attempt.")
        if case.attempts[-1] != attempt_id:
            raise HTTPException(409, "A newer attempt exists. Reload.")
        reason = body.reason.strip()
        actor = auth.staff_identity(authorization)
        if a.confirmed:
            same = a.confirmed["label"] == body.decision.value and a.confirmed["reason"] == reason and a.confirmed["by_role"] == role and a.confirmed.get("by", actor) == actor
            if same:  # an identical repeat (double click, retry) changes nothing: no second decision, audit row or message
                return {"ok": True, "idempotent_replay": True, "revision": case.revision, "state": case.state.value}
            raise HTTPException(409, "A decision is already recorded for this attempt.")
        if body.expected_revision != case.revision:
            raise HTTPException(409, f"Case changed (revision {case.revision}). Reload and review again.")
        if len(reason) < 8:
            raise HTTPException(422, "A reason of at least 8 characters is required.")
        d = a.decision
        if d.workflow is Workflow.FRAUD_DESK and role != "fraud_desk":
            raise HTTPException(403, "Fraud-desk sign-in required for this case.")
        if d.workflow is Workflow.FRAUD_DESK and body.dismiss_fraud_flag:
            if body.decision in (DecisionLabel.REJECT,):
                raise HTTPException(422, "Dismissing the flag needs a non-reject decision.")
        elif d.workflow is Workflow.FRAUD_DESK and body.decision is not DecisionLabel.REJECT:
            raise HTTPException(422, "Confirm the reject, or dismiss the flag with a reason.")
        if d.workflow is Workflow.REVIEWER_CONFIRM_REJECT and role != "reviewer":
            raise HTTPException(403, "Severe-damage repair decisions stay with inspection reviewers.")
        if d.workflow in (Workflow.SURVEYOR, Workflow.TECHNICAL_REVIEW):
            raise HTTPException(422, "This case goes to a surveyor or technical review, not a desk decision.")
        if body.decision is DecisionLabel.RESHOOT and not d.reshoot_items:
            raise HTTPException(422, "No re-shoot items exist for this attempt.")
        if body.decision in (DecisionLabel.APPROVE, DecisionLabel.APPROVE_WITH_EXCLUSIONS):
            if _manual_photo_jobs(attempt_id) and not body.photo_findings_reviewed:
                raise HTTPException(422, "Review the captured photos and low-confidence findings before approving (photo_findings_reviewed).")
            if (a.inference_status == "real" or not insurer.demo_mode()) and assessment.approval_blockers(a):
                raise HTTPException(422, "Panel evidence is unresolved. Review each panel, request clearer views, or arrange a physical inspection.")
            if "UNVERIFIED:IDENTITY_NOT_CHECKED" in d.reasons and not body.identity_verified:
                raise HTTPException(422, "Confirm you checked the plate and chassis in the evidence (identity_verified).")
            if body.decision is DecisionLabel.APPROVE and d.damage_register:
                raise HTTPException(422, "Damage is on the register: choose approve with exclusions.")
            if any(x.severity >= 3 for x in d.damage_register):
                raise HTTPException(422, "Severity 3 damage cannot be approved. Reject for repair first.")
        a.confirmed = {
            "label": body.decision.value, "by_role": role, "by": actor, "at": utcnow().isoformat(), "reason": reason,
            "recommendation_was": d.recommendation.value if d.recommendation else None, "workflow_was": d.workflow.value,
            "override": (d.recommendation is None) or body.decision != d.recommendation,
            "register_text": ", ".join(f"{x.panel.value.replace('_', ' ').lower()} ({x.damage_type.value.lower()})" for x in d.damage_register) or None,
            "identity_verified_by_reviewer": body.identity_verified, "fraud_flag_dismissed": body.dismiss_fraud_flag,
            "photo_findings_reviewed": body.photo_findings_reviewed,
        }
        a.audit.append({"at": a.confirmed["at"], "event": "HUMAN_DECISION", "role": role, "by": actor, "label": body.decision.value, "reason": reason})
        a.state = CaseState.RESHOOT_REQUIRED if body.decision is DecisionLabel.RESHOOT else CaseState.DECIDED
        case.state = a.state
        case.revision += 1
        db.put("attempts", attempt_id, a.model_dump(mode="json"))
        db.put("cases", case.case_id, case.model_dump(mode="json"))
        proj = customer_projection(case, a)
        if a.state is not CaseState.RESHOOT_REQUIRED and proj.get("message"):   # a reshoot request was already queued at analysis
            workflow.enqueue(db, case.case_id, attempt_id, "DECISION_CONFIRMED", proj["message"], variant=body.decision.value)
        insurer.on_attempt_update(a)
        return {"ok": True, "revision": case.revision, "state": case.state.value}


@app.get("/api/review/tasks")
def review_tasks(role: str = Depends(reviewer_only)) -> list[dict]:
    out = []
    for t in db.list("tasks"):
        t = dict(t)
        if role != "fraud_desk":
            t["internal_reasons"] = ["RESTRICTED"]
        out.append(t)
    return out


def _outbox_view(rows: list[dict], role: str) -> list[dict]:
    """Reviewers see customer-facing categories; the internal kind (which can name a fraud referral) is fraud-desk only."""
    if role == "fraud_desk":
        return rows
    return [{**{k: v for k, v in r.items() if k != "kind"}, "kind": r.get("customer_category", "update")} for r in rows]


@app.get("/api/review/outbox")
def review_outbox(role: str = Depends(reviewer_only)) -> list[dict]:
    return _outbox_view(db.list("outbox"), role)


@app.get("/api/review/cases/{case_id}/audit")
def case_audit(case_id: str, role: str = Depends(reviewer_only)) -> dict:
    case = _case(case_id)
    events, att = [], [_attempt(i) for i in case.attempts]
    for a in att:
        for e in a.audit:
            ev = {"attempt": a.number, "attempt_id": a.attempt_id, **e}
            if role != "fraud_desk" and a.decision and a.decision.workflow is Workflow.FRAUD_DESK:
                ev.pop("workflow", None); ev.pop("recommendation", None)
            events.append(ev)
    events.sort(key=lambda e: e["at"])
    msgs = _outbox_view([r for r in db.list("outbox") if r["case_id"] == case_id], role)
    tasks = [t for t in db.list("tasks") if t["case_id"] == case_id]
    if role != "fraud_desk":
        tasks = [{**t, "internal_reasons": ["RESTRICTED"]} for t in tasks]
    return {"case_id": case_id, "revision": case.revision, "state": case.state.value, "events": events, "customer_messages": msgs, "tasks": tasks}


@app.get("/api/cases/{case_id}/notifications")
def my_notifications(case_id: str, who: str = Depends(customer_case_id)) -> list[dict]:
    if who != case_id:
        raise HTTPException(404, "Not found")
    # neutral category only: the internal kind (which can name a fraud referral) is never returned to customers
    return [{"category": r.get("customer_category", "update"), "text": r["text"], "at": r["created_at"]} for r in db.list("outbox") if r["case_id"] == case_id]


@app.post("/api/review/evidence/{media_id}/signed-url", dependencies=[Depends(reviewer_only)])
def signed_url(media_id: str) -> dict:
    if not db.get("media", media_id):
        raise HTTPException(404, "Not found")
    exp = int(time.time()) + 120
    return {"url": f"/api/evidence/{media_id}?exp={exp}&sig={auth.make_evidence_url_sig(media_id, exp)}", "expires_in_s": 120}


def _log_evidence_access(m: dict, via: str, request: Request) -> None:
    """Audit that staff actually opened evidence. Logged once per media per 30 s, on the first byte-range request only."""
    rng = request.headers.get("range")
    if rng and not rng.startswith("bytes=0-"):
        return
    try:
        with _finalize_lock:
            d = db.get("attempts", m["attempt_id"])
            if not d:
                return
            now = time.time()
            for e in reversed(d.get("audit", [])[-6:]):
                if e.get("event") == "EVIDENCE_ACCESS" and e.get("media_id") == m["media_id"] and now - e.get("ts", 0) < 30:
                    return
            d.setdefault("audit", []).append({"at": utcnow().isoformat(), "ts": now, "event": "EVIDENCE_ACCESS", "media_id": m["media_id"],
                                              "kind": m["kind"], "via": via, "range": rng or "full", "viewer_ua": (request.headers.get("user-agent") or "")[:200]})
            db.put("attempts", m["attempt_id"], d)
    except Exception:  # auditing must never break playback
        pass


@app.get("/api/evidence/{media_id}")
def evidence(request: Request, media_id: str, exp: Optional[int] = None, sig: Optional[str] = None, authorization: Optional[str] = Header(None)):
    ok = auth.is_reviewer(authorization) or (exp is not None and sig is not None and auth.verify_evidence_url(media_id, exp, sig))
    if not ok:
        raise HTTPException(403, "Not authorised")
    try:
        m = db.get("media", media_id)
    except ValueError:
        m = None
    if not m:
        raise HTTPException(404, "Not found")
    _log_evidence_access(m, "bearer" if auth.is_reviewer(authorization) else "signed_url", request)
    path = storage.path(m["storage_key"])
    return FileResponse(path, media_type=m["content_type"], headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


# ------------------------------------------------------------------ static web app
import mimetypes
mimetypes.add_type("image/webp", ".webp")   # a slim Linux image may not know WebP: serve it with the right type
_dist = repo_root() / "apps" / "web" / "dist"
if _dist.exists():
    class _ImmutableStatic(StaticFiles):
        """/assets files have a content hash in their name, so a browser may keep them for a year."""
        async def get_response(self, path, scope):
            resp = await super().get_response(path, scope)
            if resp.status_code == 200:
                resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return resp

    app.mount("/assets", _ImmutableStatic(directory=_dist / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        f = (_dist / full_path).resolve()
        if full_path and _dist.resolve() in f.parents and f.is_file():
            # photos, icons and the on-phone detector weights rarely change: let the phone keep them (no re-download on every visit)
            week = full_path.startswith(("models/", "images/", "cars/")) or full_path.endswith((".png", ".webp", ".jpg", ".svg", ".json"))
            return FileResponse(f, headers={"Cache-Control": "public, max-age=604800" if week else "no-cache"})
        return FileResponse(_dist / "index.html", headers={"Cache-Control": "no-cache"})   # always check for a new version of the app shell
