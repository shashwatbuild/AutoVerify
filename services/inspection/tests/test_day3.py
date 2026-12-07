"""Day 3 acceptance: what was actually filmed, identity from OCR, resumable uploads, interrupted recording."""
import hashlib
import json
import time

import pytest
from fastapi.testclient import TestClient

from app import checks
from app.main import app, db
from app.schemas import ShotCode
from app.vision.base import FrameInput, ProviderResult, ViewCheck
from conftest import text_png
from test_api import REV, client, detail, fresh_case, submit  # reuse helpers


def reasons(aid):
    return detail(aid)["decision"]["reasons"]


# ------------------------------------------------ 3. verify what the customer actually filmed
def force_view(monkeypatch, mapping):
    """Make the (fixture) classifier report a different view for chosen shots, like a real model would."""
    from app.vision import fixture
    orig = fixture.FixtureProvider.analyze_frame

    def patched(self, frame: FrameInput) -> ProviderResult:
        res = orig(self, frame)
        if frame.shot_code.value in mapping:
            res.view = ViewCheck(view=mapping[frame.shot_code.value], confidence=0.9, whole_target_visible=True, cues="test: filmed the other side")
        return res
    monkeypatch.setattr(fixture.FixtureProvider, "analyze_frame", patched)


def test_right_side_filmed_for_left_side_step_leaves_left_side_unverified_with_reason(clip, monkeypatch):
    force_view(monkeypatch, {"LEFT_SIDE": "RIGHT_SIDE"})
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    assert d["decision"]["recommendation"] == "RESHOOT"
    assert "UNUSABLE_SHOT:LEFT_SIDE:WRONG_VIEW" in d["decision"]["reasons"]
    chk = d["shot_checks"]["LEFT_SIDE"]
    assert chk["expected_view"] == "LEFT_SIDE" and chk["observed_view"] == "RIGHT_SIDE" and "WRONG_VIEW" in chk["reasons"]
    assert chk["view_provenance"] == "FIXTURE" and chk["sharpness"] > 0 and chk["hold_ms"] == 4000      # evidence retained
    msg = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert msg["reshoot_shots"] == ["LEFT_SIDE"] and "different side" in msg["message"]
    # the wrong-view frame is the only source of the fixture's possible dent: it must not reach the rules
    assert any(f["state"] == "POSSIBLE_DENT" for f in d["findings"])                      # raw observation retained for review
    assert not any(x.startswith("UNCERTAIN_FINDING") for x in d["decision"]["reasons"])   # but it cannot drive the outcome
    assert d["state"] == "RESHOOT_REQUIRED"


def test_adjacent_view_is_acceptable_but_opposite_side_is_not():
    assert checks.view_acceptable(ShotCode.LEFT_SIDE, "FRONT_LEFT_45")
    assert checks.view_acceptable(ShotCode.FRONT, "FRONT_RIGHT_45")
    assert not checks.view_acceptable(ShotCode.LEFT_SIDE, "RIGHT_SIDE")
    assert not checks.view_acceptable(ShotCode.REAR, "FRONT")
    assert not checks.view_acceptable(ShotCode.ODOMETER, "ENGINE_BAY")


def test_unknown_view_is_unverified_for_a_person_not_a_reshoot(clip, monkeypatch):
    force_view(monkeypatch, {"RIGHT_SIDE": "UNKNOWN"})
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    assert "UNVERIFIED:VIEW:RIGHT_SIDE" in d["decision"]["reasons"] and d["decision"]["workflow"] == "HUMAN_REVIEW"


def test_short_hold_and_blur_are_recorded_and_requested(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    # a 1.5 s "auto" hold is not a usable stable window
    a1 = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    marks = [dict(shot_code="FRONT", method="auto_hold", start_offset_ms=9000, capture_offset_ms=10500, frame_id="f1")]
    man = dict(case_id=cid, attempt_id=a1["attempt_id"], nonce=a1["nonce"], mime_type="video/mp4", recording_duration_ms=62000, marks=marks)
    r = client.post(f"/api/attempts/{a1['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(man)},
                    files=[("recording", ("r.mp4", clip.read_bytes(), "video/mp4")), ("frames", ("f1.png", text_png("MH 53 XV 3282"), "image/png"))])
    assert r.status_code == 200
    d = detail(a1["attempt_id"])
    assert "SHORT_HOLD" in d["shot_checks"]["FRONT"]["reasons"]
    assert "UNUSABLE_SHOT:FRONT:SHORT_HOLD" in d["decision"]["reasons"]


# ------------------------------------------------ 4. identity from OCR
def test_one_character_plate_slip_with_matching_chassis_continues_without_reshoot_or_fraud(clip):
    cid, hdr = fresh_case("demo-clean-0001")                       # declared MH 53 XV 3282
    a, _ = submit(clip, cid, hdr, front="MH 53 XV 3283", rear="MH 53 XV 3283")   # last digit slips, chassis matches
    d = detail(a["attempt_id"])
    assert "PLATE_OCR_SLIP_TOLERATED" in d["decision"]["annotations"]
    assert d["decision"]["reshoot_items"] == []
    assert not any("FRAUD" in r or "IDENTITY" in r for r in d["decision"]["reasons"])
    assert d["identity_reads"]["plate_front"]["text"] == "MH53XV3283" and d["identity_reads"]["chassis"]["text"] == "817621"


def test_unreadable_chassis_requests_targeted_reshoot_of_that_shot(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, chassis=None)
    d = detail(a["attempt_id"])
    assert d["decision"]["recommendation"] == "RESHOOT" and "ID:CHASSIS" in d["decision"]["reshoot_items"]
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["reshoot_shots"] == ["CHASSIS_NUMBER"] and st["full_redo"] is False and "chassis" in st["message"].lower()
    assert d["identity_reads"]["chassis"]["readable"] is False and d["identity_reads"]["chassis"]["reason"]


def test_leading_zeros_in_chassis_are_preserved_and_match(clip):
    r = client.post("/api/invites/redeem", json={"code": "demo-zeros-0003"})
    cid, hdr = r.json()["case"]["case_id"], {"Authorization": f"Bearer {r.json()['token']}"}
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    assert d["identity_reads"]["chassis"]["text"] == "007123"
    assert not any(x.startswith("IDENTITY") or x.startswith("CHASSIS") for x in d["decision"]["reasons"])


def test_unreadable_rear_plate_requests_only_the_rear(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, rear=None)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["reshoot_shots"] == ["REAR"] and "rear number plate" in st["message"].lower()


def test_plate_matches_but_chassis_differs_goes_to_identity_review(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, chassis="999999")
    d = detail(a["attempt_id"])
    assert d["decision"]["workflow"] == "IDENTITY_REVIEW" and "IDENTITY_PLATE_OK_CHASSIS_DIFFERS" in d["decision"]["reasons"]
    assert "fraud" not in json.dumps(client.get(f"/api/cases/{cid}/status", headers=hdr).json()).lower()


def test_both_differ_is_wrong_vehicle_for_the_fraud_desk_with_neutral_copy(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    d = detail(a["attempt_id"], {"Authorization": "Bearer test-fraud-token-not-real"})
    assert d["decision"]["workflow"] == "FRAUD_DESK"
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert "surveyor will contact you" in st["message"].lower() and "fraud" not in json.dumps(st).lower()


def test_front_and_rear_plates_that_conflict_go_to_identity_review(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="MH 53 XV 3282", rear="KA 01 AB 1234")
    assert detail(a["attempt_id"])["decision"]["workflow"] == "IDENTITY_REVIEW"


def test_missing_odometer_alone_is_advisory(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"ODOMETER"})
    d = detail(a["attempt_id"])
    assert d["decision"]["reshoot_items"] == [] and "ODOMETER_NOT_VERIFIED" in d["decision"]["advisories"]


def test_clean_walkaround_with_verified_identity_reaches_review_only_because_of_the_fixture_dent(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    r = detail(a["attempt_id"])["decision"]["reasons"]
    assert "UNCERTAIN_FINDING:LEFT_FRONT_DOOR" in r and not any(x.startswith("IDENTITY") for x in r)


# ------------------------------------------------ 1. interrupted recording
def test_interrupted_recording_marks_the_gap_and_asks_for_the_affected_angles_only(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    # screen locked from 17.5 s to 26 s: steps 4 (13-17s window) .. covers LEFT_SIDE? gap overlaps shots whose span intersects it
    gap = [dict(start_offset_ms=17500, end_offset_ms=26000, reason="screen_locked")]
    a, _ = submit(clip, cid, hdr, gaps=gap)
    d = detail(a["attempt_id"])
    bad = [s for s, c in d["shot_checks"].items() if "CONTINUITY_GAP" in c["reasons"]]
    assert bad and set(bad) < set(d["shot_checks"])                        # some shots, not all
    assert d["decision"]["recommendation"] == "RESHOOT" and "RECORDING_INTERRUPTED" in d["decision"]["reasons"]
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert set(st["reshoot_shots"]) == set(bad) and "interrupted" in st["message"].lower()


def test_gap_that_never_resumed_discards_everything_after_it(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, gaps=[dict(start_offset_ms=30000, end_offset_ms=None, reason="recorder_error")])
    d = detail(a["attempt_id"])
    late = [s for s, c in d["shot_checks"].items() if c["hold_ms"] is not None and "CONTINUITY_GAP" in c["reasons"]]
    assert len(late) >= 5


# ------------------------------------------------ 2. resumable uploads
def sha(b): return hashlib.sha256(b).hexdigest()


def open_attempt(clip, code="demo-clean-0001"):
    cid, hdr = fresh_case(code)
    a = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    return cid, hdr, a


def test_dropped_connection_resumes_from_last_confirmed_chunk_and_is_not_a_reshoot(clip, monkeypatch):
    monkeypatch.setattr("app.main.CHUNK", 1000 * 100)               # small chunks so the clip spans several
    data = clip.read_bytes()
    cid, hdr, a = open_attempt(clip)
    s = client.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr,
                    json=dict(size=len(data), sha256=sha(data), mime_type="video/mp4")).json()
    n, cs = s["total_chunks"], s["chunk_size"]
    assert n >= 3
    # connection drops after two chunks
    for i in range(2):
        assert client.put(f"/api/uploads/{s['upload_id']}/chunks/{i}", headers=hdr, content=data[i * cs:(i + 1) * cs]).status_code == 200
    # page reloads: status tells us exactly what the server confirmed
    st = client.get(f"/api/uploads/{s['upload_id']}", headers=hdr).json()
    assert st["received"] == [0, 1]
    # premature completion is refused
    assert client.post(f"/api/uploads/{s['upload_id']}/complete", headers=hdr).status_code == 409
    # resume: re-asking for the same file returns the same session; resend one duplicate, then the rest
    again = client.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr, json=dict(size=len(data), sha256=sha(data), mime_type="video/mp4")).json()
    assert again["upload_id"] == s["upload_id"] and again["received"] == [0, 1]
    assert client.put(f"/api/uploads/{s['upload_id']}/chunks/1", headers=hdr, content=data[cs:2 * cs]).status_code == 200   # duplicate is idempotent
    assert client.put(f"/api/uploads/{s['upload_id']}/chunks/1", headers=hdr, content=b"x" * cs).status_code in (409, 422)   # different bytes refused
    for i in range(2, n):
        assert client.put(f"/api/uploads/{s['upload_id']}/chunks/{i}", headers=hdr, content=data[i * cs:(i + 1) * cs]).status_code == 200
    done = client.post(f"/api/uploads/{s['upload_id']}/complete", headers=hdr)
    assert done.status_code == 200 and done.json()["media_id"]
    # finalize with the upload id (twice: a double submit)
    manifest = dict(case_id=cid, attempt_id=a["attempt_id"], nonce=a["nonce"], mime_type="video/mp4", recording_duration_ms=62000, marks=[])
    r1 = client.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(manifest), "upload_id": s["upload_id"]})
    r2 = client.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(manifest), "upload_id": s["upload_id"]})
    assert r1.status_code == 200 and r2.status_code == 200 and r2.json().get("idempotent_replay") is True
    rec = detail(a["attempt_id"])["recording_media_id"]
    assert client.get(f"/api/evidence/{rec}", headers=REV).content == data                          # byte-identical
    # nothing here consumed a customer re-shoot: still the first attempt
    assert detail(a["attempt_id"])["number"] == 1


def test_expired_upload_session_is_renewed_and_keeps_confirmed_chunks(clip, monkeypatch):
    monkeypatch.setattr("app.main.CHUNK", 1000 * 100)
    data = clip.read_bytes()
    cid, hdr, a = open_attempt(clip)
    body = dict(size=len(data), sha256=sha(data), mime_type="video/mp4")
    s = client.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr, json=body).json()
    cs = s["chunk_size"]
    client.put(f"/api/uploads/{s['upload_id']}/chunks/0", headers=hdr, content=data[:cs])
    sess = db.get("uploads", s["upload_id"]); sess["expires_at"] = time.time() - 10; db.put("uploads", s["upload_id"], sess)   # expire it
    assert client.get(f"/api/uploads/{s['upload_id']}", headers=hdr).status_code == 410
    assert client.put(f"/api/uploads/{s['upload_id']}/chunks/1", headers=hdr, content=data[cs:2 * cs]).status_code == 410
    renewed = client.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr, json=body).json()
    assert renewed["upload_id"] != s["upload_id"] and renewed["received"] == [0]          # chunk 0 survived
    for i in range(1, renewed["total_chunks"]):
        assert client.put(f"/api/uploads/{renewed['upload_id']}/chunks/{i}", headers=hdr, content=data[i * cs:(i + 1) * cs]).status_code == 200
    assert client.post(f"/api/uploads/{renewed['upload_id']}/complete", headers=hdr).status_code == 200


def test_corrupt_or_tampered_upload_is_rejected(clip, monkeypatch):
    monkeypatch.setattr("app.main.CHUNK", 1000 * 100)
    data = clip.read_bytes()
    cid, hdr, a = open_attempt(clip)
    s = client.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr, json=dict(size=len(data), sha256=sha(data), mime_type="video/mp4")).json()
    cs = s["chunk_size"]
    bad = client.put(f"/api/uploads/{s['upload_id']}/chunks/0", headers={**hdr, "X-Chunk-Sha256": "0" * 64}, content=data[:cs])
    assert bad.status_code == 422                                                      # hash mismatch
    assert client.put(f"/api/uploads/{s['upload_id']}/chunks/0", headers=hdr, content=data[:cs - 1]).status_code == 422   # wrong length
    assert client.put(f"/api/uploads/{s['upload_id']}/chunks/99", headers=hdr, content=b"x").status_code == 422
    # another customer's session is invisible
    cid2, hdr2 = fresh_case("demo-dent-0002")
    assert client.get(f"/api/uploads/{s['upload_id']}", headers=hdr2).status_code == 404
    # right sizes, wrong content: whole-file checksum catches it at completion
    for i in range(s["total_chunks"]):
        part = data[i * cs:(i + 1) * cs]
        client.put(f"/api/uploads/{s['upload_id']}/chunks/{i}", headers=hdr, content=part if i else bytes(len(part)))
    assert client.post(f"/api/uploads/{s['upload_id']}/complete", headers=hdr).status_code in (415, 422)


def test_server_crash_during_analysis_is_technical_review_and_does_not_count_as_a_reshoot(clip, monkeypatch):
    from app import pipeline
    monkeypatch.setattr(pipeline, "run_vision", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    cid, hdr = fresh_case("demo-clean-0001")
    a1, _ = submit(clip, cid, hdr)
    d = detail(a1["attempt_id"])
    assert d["decision"]["workflow"] == "TECHNICAL_REVIEW" and d["decision"]["recommendation"] is None
    assert any(e["event"] == "PROCESSING_ERROR" for e in d["audit"])
    monkeypatch.undo()
    # the customer may try again, and it is their FIRST counted attempt
    a2 = client.post(f"/api/cases/{cid}/attempts", headers=hdr)
    assert a2.status_code == 200 and a2.json()["number"] == 1


def test_gap_between_marked_views_cannot_support_automatic_approval(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, gaps=[dict(start_offset_ms=0, end_offset_ms=100, reason="recorder_paused")])
    d = detail(a["attempt_id"])
    assert d['decision']['recommendation'] != 'APPROVE'
    assert any(r == 'UNVERIFIED:RECORDING_CONTINUITY' for r in d['decision']['reasons'])
