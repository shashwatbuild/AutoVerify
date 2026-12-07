"""Insurer middleware flow: request -> SMS link -> customer -> analysis -> review -> signed webhook -> cover."""
import json
import re
import time

import pytest

from app import insurer
from app.main import db
from conftest import frame_png
from test_api import FRD, REV, client, decide, detail, submit

KEY = {"X-Insurer-Key": None}
FORBIDDEN = re.compile(r"\b(fraud\w*|suspect\w*|moir\w*|replay\w*|mismatch\w*|old video|conceal\w*|tamper\w*|fake|reject\w*)\b", re.I)
_n = {"i": 0}


def request_body(**over):
    _n["i"] += 1
    body = {"policy_no": f"POL-T-{_n['i']}-{int(time.time()*1000)%100000}", "customer_name": "Asha Verma", "mobile": "9876543210", "trigger": "BREAK_IN",
            "vehicle": {"make": "Hyundai", "model": "i20", "colour": "white", "registration_no": "MH 02 AB 1234", "chassis_last6": "654321",
                        "segment": "Hatchback", "declared_value_inr": 575000}}
    body.update(over)
    return body


def create(**over):
    r = client.post("/api/insurer/inspections", json=request_body(**over))
    assert r.status_code == 200, r.text
    return r.json()


def open_link(res):
    code = res["link"].rsplit("/", 1)[1]
    r = client.post("/api/invites/redeem", json={"code": code})
    assert r.status_code == 200, r.text
    return r.json()["case"]["case_id"], {"Authorization": f"Bearer {r.json()['token']}"}


def test_creating_an_inspection_sends_an_sms_link_and_puts_own_damage_cover_on_hold():
    res = create()
    assert res["status"] == "LINK_SENT" and res["link"].startswith("http") and "/c/" in res["link"]
    assert res["own_damage_cover"] == "ON_HOLD" and res["third_party_cover"] == "ACTIVE"
    assert res["customer"] == "A*** V****" and res["mobile"].startswith("98")            # masked on every insurer-facing view
    inbox = client.get("/api/demo/inbox", params={"mobile": "9876543210"}).json()["messages"]
    sms = [m for m in inbox if m["inspection_id"] == res["inspection_id"]]
    assert len(sms) == 1 and res["link"] in sms[0]["text"] and sms[0]["category"] == "link"
    d = client.get(f"/api/insurer/inspections/{res['inspection_id']}").json()
    assert [e["event"] for e in d["timeline"]] == ["INSPECTION_REQUESTED", "LINK_SENT"]


def test_a_retried_request_does_not_create_a_second_inspection_or_sms():
    body = request_body()
    a = client.post("/api/insurer/inspections", json=body).json()
    b = client.post("/api/insurer/inspections", json=body).json()
    assert b["idempotent_replay"] is True and b["inspection_id"] == a["inspection_id"]
    assert len([m for m in db.list("outbox") if m["case_id"] == a["inspection_id"]]) == 1


def test_scope_rules_no_inspection_for_clean_renewals_and_survey_for_high_value_or_commercial():
    assert create(trigger="RENEWAL_NO_BREAK")["status"] == "NOT_REQUIRED"
    big = request_body(); big["vehicle"]["declared_value_inr"] = 2_500_001
    assert client.post("/api/insurer/inspections", json=big).json()["status"] == "PHYSICAL_SURVEY_REQUIRED"
    exact = request_body(); exact["vehicle"]["declared_value_inr"] = 2_500_000
    assert client.post("/api/insurer/inspections", json=exact).json()["status"] == "LINK_SENT"           # exactly 25 lakh is in scope
    com = request_body(); com["vehicle"]["commercial"] = True
    assert client.post("/api/insurer/inspections", json=com).json()["status"] == "PHYSICAL_SURVEY_REQUIRED"


def test_opening_the_link_is_tracked_and_expired_links_are_refused():
    res = create()
    cid, hdr = open_link(res)
    open_link(res)                                                                                   # a second open adds no second event
    tl = [e["event"] for e in client.get(f"/api/insurer/inspections/{cid}").json()["timeline"]]
    assert tl.count("LINK_OPENED") == 1
    c = db.get("cases", cid); c["invite_expires_at"] = time.time() - 5; db.put("cases", cid, c)
    code = res["link"].rsplit("/", 1)[1]
    assert client.post("/api/invites/redeem", json={"code": code}).status_code == 410


def test_full_flow_review_confirmation_sends_a_signed_webhook_and_only_then_activates_cover(clip):
    res = create()
    cid, hdr = open_link(res)
    a, r = submit(clip, cid, hdr)
    assert r.status_code == 200, r.text
    # analysis finished: the fixture dent is held for a person, so the insurer sees UNDER_REVIEW and cover stays on hold
    d = client.get(f"/api/insurer/inspections/{cid}").json()
    assert d["status"] == "UNDER_REVIEW" and d["own_damage_cover"] == "ON_HOLD"
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert "after your inspection is approved" in st["cover"]["text"] and st["cover"]["own_damage"] == "ON_HOLD"
    assert [w["type"] for w in d["webhook_deliveries"]] == ["UNDER_REVIEW"]
    # a person confirms: the insurer gets INSPECTION_APPROVED_WITH_EXCLUSIONS, then cover becomes active
    rev = detail(a["attempt_id"])["case_revision"]
    assert decide(a["attempt_id"], rev, "APPROVE_WITH_EXCLUSIONS", reason="checked the dent and the identity reads").status_code == 200
    d = client.get(f"/api/insurer/inspections/{cid}").json()
    types = [w["type"] for w in d["webhook_deliveries"]]
    assert types == ["UNDER_REVIEW", "INSPECTION_APPROVED_WITH_EXCLUSIONS"] and all(w["status"] == "DELIVERED" for w in d["webhook_deliveries"])
    assert d["own_damage_cover"] == "ACTIVE" and d["status"] == "INSPECTION_APPROVED_WITH_EXCLUSIONS"
    events = [e["event"] for e in d["timeline"]]
    for must in ("INSPECTION_REQUESTED", "LINK_SENT", "LINK_OPENED", "CAPTURE_STARTED", "UPLOAD_COMPLETE", "ANALYSIS_COMPLETE", "REVIEWER_DECISION", "POLICY_UPDATED"):
        assert must in events, must
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["cover"]["own_damage"] == "ACTIVE" and "confirmed by your insurer" in st["cover"]["text"]
    # a repeated decision (double click) sends nothing more
    decide(a["attempt_id"], rev, "APPROVE_WITH_EXCLUSIONS", reason="checked the dent and the identity reads")
    assert len(client.get(f"/api/insurer/inspections/{cid}").json()["webhook_deliveries"]) == 2


def test_webhook_signature_is_verified_and_duplicates_are_ignored():
    res = create()
    cid = res["inspection_id"]
    body = json.dumps({"event_id": "evt-1", "type": "INSPECTION_APPROVED", "inspection_id": cid, "policy_no": res["policy_no"], "outcome": {}}, sort_keys=True).encode()
    assert insurer.mock_insurer_receive(body, "sha256=deadbeef", "evt-1")["accepted"] is False             # tampered or wrong secret
    good = insurer._sign(body)
    first = insurer.mock_insurer_receive(body, good, "evt-1")
    assert first["accepted"] and "ACTIVATED" in first["action"]
    again = insurer.mock_insurer_receive(body, good, "evt-1")
    assert again == {"accepted": True, "duplicate": True}
    assert len(client.get(f"/api/insurer/policies/{res['policy_no']}").json()["history"]) == 2           # request + one activation only


def test_a_wrong_vehicle_is_a_neutral_surveyor_status_for_the_insurer_with_no_fraud_wording(clip):
    res = create()
    cid, hdr = open_link(res)
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    d = client.get(f"/api/insurer/inspections/{cid}").json()
    assert d["status"] == "SURVEYOR_REQUIRED" and d["own_damage_cover"] == "ON_HOLD_SURVEYOR_VISIT"
    everything = json.dumps(d) + json.dumps(client.get(f"/api/cases/{cid}/status", headers=hdr).json())
    assert not FORBIDDEN.search(everything)
    assert detail(a["attempt_id"], FRD)["decision"]["workflow"] == "FRAUD_DESK"                          # the desk still gets the real reason


def test_a_missing_angle_tells_the_insurer_which_shots_were_requested_again(clip):
    res = create()
    cid, hdr = open_link(res)
    submit(clip, cid, hdr, skip={"LEFT_SIDE", "REAR"})
    d = client.get(f"/api/insurer/inspections/{cid}").json()
    assert d["status"] == "RESHOOT_REQUESTED" and set(d["webhook_deliveries"][-1]["payload"]["outcome"]["reshoot_shots"]) == {"LEFT_SIDE", "REAR"}
    assert d["own_damage_cover"] == "ON_HOLD"


def test_insurer_api_authentication(monkeypatch):
    body = request_body()
    assert client.post("/api/insurer/inspections", json=body, headers={"X-Insurer-Key": "wrong"}).status_code == 401
    monkeypatch.setenv("PS03_DEMO_MODE", "0")                                                              # production-like: the key is mandatory
    assert client.post("/api/insurer/inspections", json=body).status_code == 401
    assert client.get("/api/insurer/inspections").status_code == 401
    assert client.get("/api/demo/inbox", params={"mobile": "9876543210"}).status_code == 404            # the simulated phone does not exist outside demo mode
    ok = client.post("/api/insurer/inspections", json=body, headers={"X-Insurer-Key": insurer.insurer_key()})
    assert ok.status_code == 200
    assert "X-Insurer-Key" in client.get("/api/insurer/integration").json()["auth_header"]
