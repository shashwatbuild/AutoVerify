"""API flow: invite -> attempt -> finalize -> async analysis -> reviewer decision; private evidence."""
import json
import time

import pytest
from fastapi.testclient import TestClient

from app import pipeline
from app.main import app
from app.schemas import FraudPattern, FraudSignal, ShotCode, DamageFinding, DamageType, Panel, Provenance
from conftest import blank_png, frame_png, text_png

client = TestClient(app)
REV = {"Authorization": "Bearer test-reviewer-token-not-real"}
FRD = {"Authorization": "Bearer test-fraud-token-not-real"}
SHOTS = [s.value for s in ShotCode]
_n = {"i": 0}


def session(code):
    r = client.post("/api/invites/redeem", json={"code": code})
    assert r.status_code == 200, r.text
    return r.json()["case"]["case_id"], {"Authorization": f"Bearer {r.json()['token']}"}


def fresh_case(code):
    """Seeded cases are single-use per test: reset to a clean DRAFT case."""
    from app.main import db, SEEDS
    from app.schemas import Case
    cid = {"demo-clean-0001": "DEMO-0001", "demo-dent-0002": "DEMO-0002"}[code]
    s = SEEDS[cid]
    for coll, key in (("outbox", "id"), ("tasks", "task_id")):   # a reset case starts with no messages or tasks
        for row in db.list(coll):
            if row["case_id"] == cid:
                db.delete(coll, row[key])
    db.put("cases", cid, Case(case_id=cid, invite_code=s["invite"], plate_declared_masked=s["plate_masked"], vehicle_label=s["vehicle"]).model_dump(mode="json"))
    return session(code)


SEEDED = {"DEMO-0001": ("MH 53 XV 3282", "817621"), "DEMO-0002": ("BR 11 GW 3169", "402713"), "DEMO-0003": ("MH 12 WM 3282", "007123")}


def submit(clip, case_id, hdr, skip=(), only=None, consent=False, wrong_still=False, video=None, duration=62000,
           front=..., rear=..., chassis=..., gaps=None, method="auto_hold", device=None, exterior=None, mime="video/mp4", headings=None, skip_reason="test"):
    """front/rear/chassis: text to render on that shot's still (default = the seeded record); None = unreadable."""
    if case_id in SEEDED:
        plate, vin = SEEDED[case_id]
    else:   # an inspection requested through the insurer API carries its own declared vehicle
        from app.main import db
        d = db.get("cases", case_id)["declared"]
        plate, vin = d["plate_declared"], d["chassis_last6"]
    front = plate if front is ... else front
    rear = plate if rear is ... else rear
    chassis = vin if chassis is ... else chassis
    a = client.post(f"/api/cases/{case_id}/attempts", headers=hdr).json()
    marks, files = [], []
    for i, code in enumerate(SHOTS):
        if only is not None and code not in only:
            continue
        t = 5000 + i * 4000
        if code in skip:
            marks.append(dict(shot_code=code, method="skipped", start_offset_ms=t - 4000, capture_offset_ms=t, skip_reason=skip_reason))
            continue
        fid = f"fr_{code}"
        png = _foreign_png() if wrong_still else frame_png(clip, t)
        if exterior is not None and code not in ("FRONT", "REAR", "CHASSIS_NUMBER", "ODOMETER"):
            png = exterior(code)
        idtext = {"FRONT": front, "REAR": rear, "CHASSIS_NUMBER": chassis}
        if code in idtext:
            png = text_png(idtext[code], variant=i + 1) if idtext[code] else blank_png()
        marks.append(dict(shot_code=code, method=method, start_offset_ms=t - 4000, capture_offset_ms=t, frame_id=fid,
                          client_quality={"luma": 0.6, **({"heading": headings[code]} if headings and code in headings else {})}))
        files.append(("frames", (f"{fid}.png", png, "image/png")))
    manifest = dict(case_id=case_id, attempt_id=a["attempt_id"], nonce=a["nonce"], mime_type=mime,
                    recording_duration_ms=duration, marks=marks, consent_external_vision=consent, gaps=gaps or [], device=device or {})
    data = video if video is not None else clip.read_bytes()
    r = client.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(manifest)},
                    files=[("recording", ("rec.mp4", data, "video/mp4")), *files])
    return a, r


def _foreign_png() -> bytes:
    import io
    from PIL import Image
    b = io.BytesIO()
    Image.linear_gradient("L").resize((320, 240)).convert("RGB").save(b, "PNG")   # a still that is not from this video
    return b.getvalue()


def detail(aid, h=REV):
    return client.get(f"/api/review/attempts/{aid}", headers=h).json()


def test_full_walkaround_links_finding_to_frame_recording_and_verified_timestamp(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, r = submit(clip, cid, hdr)
    assert r.status_code == 200, r.text
    d = detail(a["attempt_id"])
    assert d["state"] == "REVIEW_PENDING"                          # identity not checked -> human, not approve
    assert d["inference_status"] == "fixture" and "FIXTURE" in d["inference_label"]
    assert d["decoded_duration_ms"] and abs(d["decoded_duration_ms"] - 60000) < 1500
    possible = [f for f in d["findings"] if f["state"] == "POSSIBLE_DENT"]
    assert len(possible) == 1
    ev = possible[0]["evidence"][0]
    assert ev["shot_code"] == "LEFT_SIDE" and ev["frame_id"] == "fr_LEFT_SIDE" and ev["media_id"] == d["recording_media_id"]
    assert ev["timestamp_verified"] is True and abs(ev["timestamp_ms"] - 13000) <= 600
    assert d["timestamp_checks"]["fr_LEFT_SIDE"]["verified"] is True   # ID stills in tests are synthetic, not video frames
    assert d["decision"]["confirmed"] is False


def test_panelpilot_candidates_are_linked_to_staff_evidence_and_do_not_change_the_rules(clip, tmp_path, monkeypatch):
    import numpy as np

    model = tmp_path / "test.onnx"
    model.touch()
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(model))

    class Session:
        def run(self, _outputs, _inputs):
            output = np.zeros((1, 10, 8400), dtype=np.float32)
            output[0, :4, 0] = (320, 320, 100, 80)
            output[0, 5, 0] = 0.9  # scratch
            return [output]

    monkeypatch.setattr(pipeline.panelpilot, "_session", lambda _path: Session())
    cid, hdr = fresh_case("demo-clean-0001")
    a, r = submit(clip, cid, hdr, only={"LEFT_SIDE"})
    assert r.status_code == 200, r.text
    d = detail(a["attempt_id"])
    assert d["panelpilot"]["status"] == "complete"
    detection, = d["panelpilot"]["detections"]
    ev = detection["evidence"]
    assert detection["damage_type"] == "scratch"
    assert ev["timestamp_verified"] and ev["frame_id"] in d["frame_media_ids"]
    assert ev["media_id"] == d["recording_media_id"]
    assert d["decision"]["recommendation"] == "RESHOOT"
    assert d["decision"]["damage_register"] == []
    assert "panelpilot" not in client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert client.get(f"/api/review/attempts/{a['attempt_id']}", headers=hdr).status_code == 401


def test_unverified_timestamp_blocks_automatic_outcome(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, r = submit(clip, cid, hdr, wrong_still=True)            # stills are not from this recording
    d = detail(a["attempt_id"])
    assert any(r.startswith("UNVERIFIED:TIMESTAMP:") for r in d["decision"]["reasons"])
    ev = [f for f in d["findings"] if f["evidence"]][0]["evidence"][0]
    assert ev["timestamp_verified"] is False


def test_undecodable_recording_is_technical_review_not_a_decision(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    junk = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + b"\x00" * 4096
    a, r = submit(clip, cid, hdr, video=junk)
    d = detail(a["attempt_id"])
    assert d["decision"]["workflow"] == "TECHNICAL_REVIEW" and d["decision"]["recommendation"] is None
    assert d["inference_status"] == "not_run"


def test_missing_angle_gives_one_consolidated_reshoot_message(clip):
    cid, hdr = fresh_case("demo-dent-0002")
    a, r = submit(clip, cid, hdr, skip={"REAR", "LEFT_SIDE"})
    b = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert b["state"] == "RESHOOT_REQUIRED"
    assert "left side" in b["message"].lower() and "rear" in b["message"].lower()
    assert set(b["reshoot_shots"]) == {"REAR", "LEFT_SIDE"} and b["full_redo"] is False


def test_targeted_reshoot_merges_prior_shots_and_second_failure_goes_to_surveyor(clip):
    cid, hdr = fresh_case("demo-dent-0002")
    a1, _ = submit(clip, cid, hdr, skip={"REAR"})
    a2 = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    assert a2["number"] == 2 and a2["required_shots"] == ["REAR"]
    marks = [dict(shot_code="REAR", method="auto_hold", start_offset_ms=1000, capture_offset_ms=21000, frame_id="fr_R2")]
    man = dict(case_id=cid, attempt_id=a2["attempt_id"], nonce=a2["nonce"], mime_type="video/mp4", recording_duration_ms=30000, marks=marks)
    r = client.post(f"/api/attempts/{a2['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(man)},
                    files=[("recording", ("r.mp4", clip.read_bytes(), "video/mp4")), ("frames", ("fr_R2.png", text_png("BR 11 GW 3169"), "image/png"))])
    assert r.status_code == 200, r.text
    d = detail(a2["attempt_id"])
    assert d["decision"]["reshoot_items"] == []                    # REAR now present, other 11 carried over
    assert d["decision"]["workflow"] == "HUMAN_REVIEW"
    # carried frames keep their own recording; the new one points at the new recording
    media_ids = {e["media_id"] for f in d["findings"] for e in f["evidence"]}
    assert media_ids <= {d["recording_media_id"], detail(a1["attempt_id"])["recording_media_id"]}

    # a second submitted failure goes to a surveyor and no third reshoot is requested
    cid2, hdr2 = fresh_case("demo-clean-0001")
    submit(clip, cid2, hdr2, skip={"REAR"})
    a2b, _ = submit(clip, cid2, hdr2, only={"REAR"}, skip={"REAR"})      # customer again cannot capture REAR
    d2 = detail(a2b["attempt_id"])
    assert d2["decision"]["workflow"] == "SURVEYOR"
    assert client.get(f"/api/cases/{cid2}/status", headers=hdr2).json()["state"] == "SURVEY_REQUIRED"


def test_resubmitting_does_not_create_second_attempt_and_new_attempt_blocked_after_submit(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, r1 = submit(clip, cid, hdr)
    r2 = client.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": "{}"},
                     files=[("recording", ("r.mp4", clip.read_bytes(), "video/mp4")), ("frames", ("x.png", b"x", "image/png"))])
    assert r2.status_code == 200 and r2.json().get("idempotent_replay") is True
    assert client.post(f"/api/cases/{cid}/attempts", headers=hdr).status_code == 409   # human review pending: no new attempt


def test_customer_projection_is_neutral_and_has_no_internal_fields(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr)
    blob = json.dumps(client.get(f"/api/cases/{cid}/status", headers=hdr).json()).lower()
    for bad in ("fraud", "findings", "media_id", "storage_key", "trace", "reasons", "sha256", "unverified"):
        assert bad not in blob


def test_customer_cannot_reach_other_cases_or_reviewer_routes():
    cid, hdr = fresh_case("demo-clean-0001")
    assert client.get("/api/cases/DEMO-0002/status", headers=hdr).status_code == 404
    assert client.post("/api/cases/DEMO-0002/attempts", headers=hdr).status_code == 404
    assert client.get("/api/review/cases", headers=hdr).status_code == 401
    assert client.get("/api/review/cases").status_code == 401
    assert client.get("/api/cases/DEMO-0001/status").status_code == 401


def test_authorised_playback_range_signed_links_and_denials(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    rec = d["recording_media_id"]
    path = f"/api/evidence/{rec}"
    assert client.get(path).status_code == 403
    assert client.get(path, headers=hdr).status_code == 403
    assert client.get(path + "?exp=9999999999&sig=bad").status_code == 403
    from app import auth
    exp = int(time.time()) - 5
    assert client.get(f"{path}?exp={exp}&sig={auth.make_evidence_url_sig(rec, exp)}").status_code == 403
    full = client.get(path, headers=REV)
    assert full.status_code == 200 and full.content == clip.read_bytes()
    url = client.post(f"/api/review/evidence/{rec}/signed-url", headers=REV).json()["url"]
    ranged = client.get(url, headers={"Range": "bytes=0-99"})
    assert ranged.status_code == 206 and len(ranged.content) == 100
    other = [m for m in d["media"] if m["kind"] == "frame"][0]["media_id"]
    assert client.get(url.replace(rec, other)).status_code == 403


def test_rejects_bad_uploads(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    png = frame_png(clip, 500)
    man = dict(case_id=cid, attempt_id=a["attempt_id"], nonce="wrong", mime_type="video/mp4", recording_duration_ms=1000,
               marks=[dict(shot_code="FRONT", method="manual", start_offset_ms=0, capture_offset_ms=500, frame_id="f1")])
    def post(m, video):
        return client.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(m)},
                           files=[("recording", ("r.mp4", video, "video/mp4")), ("frames", ("f1.png", png, "image/png"))])
    assert post(man, clip.read_bytes()).status_code == 409
    man["nonce"] = a["nonce"]
    assert post(man, b"not a video at all" * 100).status_code == 415
    man["marks"][0]["capture_offset_ms"] = 99999
    assert post(man, clip.read_bytes()).status_code == 422


# ----------------------------------------------------------- reviewer decisions
def pending_case(clip, code="demo-clean-0001"):
    cid, hdr = fresh_case(code)
    a, _ = submit(clip, cid, hdr)
    return cid, hdr, a["attempt_id"]


def decide(aid, rev, label, reason="reviewed the evidence", h=REV, **kw):
    return client.post(f"/api/review/attempts/{aid}/decision", headers=h,
                       json=dict(decision=label, reason=reason, expected_revision=rev, **kw))


def test_reviewer_decision_requires_reason_and_current_revision(clip):
    cid, hdr, aid = pending_case(clip)
    rev = detail(aid)["case_revision"]
    reasons = detail(aid)["decision"]["reasons"]
    assert "UNCERTAIN_FINDING:LEFT_FRONT_DOOR" in reasons and "UNVERIFIED:IDENTITY_NOT_CHECKED" not in reasons   # identity read locally
    assert decide(aid, rev, "APPROVE", reason="short").status_code == 422
    assert decide(aid, rev + 5, "APPROVE").status_code == 409                          # stale revision
    assert decide(aid, rev, "APPROVE", h={}).status_code == 401
    ok = decide(aid, rev, "APPROVE_WITH_EXCLUSIONS")
    assert ok.status_code == 200
    again = decide(aid, ok.json()["revision"], "APPROVE_WITH_EXCLUSIONS")
    assert again.status_code == 200 and again.json()["idempotent_replay"] is True                 # identical repeat: no new decision
    assert decide(aid, ok.json()["revision"], "REJECT", reason="a different decision later").status_code == 409   # a different one cannot stack
    d = detail(aid)
    assert d["confirmed"]["label"] == "APPROVE_WITH_EXCLUSIONS" and d["confirmed"]["by_role"] == "reviewer" and d["confirmed"]["override"] is True
    assert any(e["event"] == "HUMAN_DECISION" for e in d["audit"])
    assert client.get(f"/api/cases/{cid}/status", headers=hdr).json()["state"] == "DECIDED"


def test_the_customer_sees_the_reviewers_outcome_but_not_the_reason(clip):
    cid, hdr, aid = pending_case(clip)
    status = lambda: client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert status()["state"] == "REVIEW_PENDING" and "decision" not in status()
    assert decide(aid, detail(aid)["case_revision"], "REJECT", reason="internal note for staff only").status_code == 200
    after = status()
    assert after["state"] == "DECIDED" and after["decision"] == "REJECT"
    assert "internal note" not in str(after) and "could not approve" in after["message"]


def test_reviewer_must_confirm_identity_when_ocr_did_not_run(clip, monkeypatch):
    from app import identity_ocr
    def boom(_): raise RuntimeError("ocr down")
    monkeypatch.setattr(identity_ocr, "read_plate", boom)
    monkeypatch.setattr(identity_ocr, "read_chassis_last6", boom)
    cid, hdr, aid = pending_case(clip)
    d = detail(aid)
    assert "UNVERIFIED:IDENTITY_NOT_CHECKED" in d["decision"]["reasons"]
    rev = d["case_revision"]
    assert decide(aid, rev, "APPROVE_WITH_EXCLUSIONS").status_code == 422
    assert decide(aid, rev, "APPROVE_WITH_EXCLUSIONS", identity_verified=True).status_code == 200


def _inject(monkeypatch, *, fraud=False, severe=False):
    orig = pipeline.build_observations
    def patched(*a, **k):
        o = orig(*a, **k)
        if fraud:
            o.fraud_signals.append(FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=True, provenance=Provenance.FIXTURE, detail="test"))
        if severe:
            o.damage.append(DamageFinding(panel=Panel.WINDSHIELD, damage_type=DamageType.CRACK, severity=3, provenance=Provenance.FIXTURE))
        return o
    monkeypatch.setattr(pipeline, "build_observations", patched)


def test_fraud_recommendation_stays_pending_until_fraud_desk_confirms(clip, monkeypatch):
    _inject(monkeypatch, fraud=True)
    cid, hdr, aid = pending_case(clip)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["state"] == "REVIEW_PENDING" and "surveyor will contact you" in st["message"].lower()
    assert "fraud" not in json.dumps(st).lower()
    rev = detail(aid)["case_revision"]
    assert detail(aid)["confirmed"] is None
    assert decide(aid, rev, "REJECT").status_code == 403                       # reviewer role cannot touch fraud cases
    rd = detail(aid, REV)
    assert rd["restricted"] is True and "FRAUD" not in json.dumps(rd["decision"]["reasons"])
    assert "FRAUD_SUSPECTED_SCREEN_RECORDING" in json.dumps(detail(aid, FRD)["decision"]["reasons"])
    assert decide(aid, rev, "APPROVE", h=FRD).status_code == 422   # confirm reject or dismiss with reason
    assert decide(aid, rev, "REJECT", h=FRD).status_code == 200
    assert detail(aid, FRD)["confirmed"]["by_role"] == "fraud_desk"


def test_severe_damage_recommendation_pending_then_confirmed_releases_repair_copy(clip, monkeypatch):
    _inject(monkeypatch, severe=True)
    cid, hdr, aid = pending_case(clip)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["state"] == "REVIEW_PENDING" and "repair" not in st["message"].lower()      # not told before confirmation
    d = detail(aid)
    assert d["decision"]["workflow"] in ("REVIEWER_CONFIRM_REJECT", "HUMAN_REVIEW")
    rev = d["case_revision"]
    assert decide(aid, rev, "APPROVE").status_code == 422          # severity 3 cannot be approved
    if d["decision"]["workflow"] == "REVIEWER_CONFIRM_REJECT":
        assert decide(aid, rev, "REJECT").status_code == 200
        assert "repair" in client.get(f"/api/cases/{cid}/status", headers=hdr).json()["message"].lower()


def test_external_model_needs_both_operator_flag_and_customer_consent(clip, monkeypatch):
    monkeypatch.setenv("PS03_VISION_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "k-not-real")
    monkeypatch.setenv("PS03_EXTERNAL_VISION_ON_UPLOADS", "1")
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, consent=False)
    d = detail(a["attempt_id"])
    assert d["inference_status"] == "blocked" and "consent" in d["inference_note"].lower()
    assert d["decision"]["workflow"] == "HUMAN_REVIEW" and any(r.startswith("UNVERIFIED:PANEL:") for r in d["decision"]["reasons"])


def _final_status(cid, hdr):
    import time
    for _ in range(90):
        j = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
        if j.get("state") != "ANALYZING":
            return j
        time.sleep(1)
    raise AssertionError("analysis did not finish")


def test_demo_exterior_only_test_attempt_is_not_asked_for_the_views_it_left_out(clip):
    """The model-test switch on the main flow: eight exterior views, no chassis / engine bay / roof / odometer, and the result must not ask for them."""
    from app.main import EXTERIOR_ONLY_SKIPS
    left_out = {s.value for s in EXTERIOR_ONLY_SKIPS}
    exterior = [c for c in SHOTS if c not in left_out]
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr, only=exterior)                                    # control: a normal attempt that sends only those eight is told to record the rest
    control = _final_status(cid, hdr)
    assert control["state"] == "RESHOOT_REQUIRED" and set(control["reshoot_shots"]) & left_out
    cid, hdr = fresh_case("demo-clean-0001")
    a = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    assert client.post(f"/api/demo/attempts/{a['attempt_id']}/scope", headers=hdr, json={"exterior_only": True}).status_code == 200
    submit(clip, cid, hdr, only=exterior)
    scoped = _final_status(cid, hdr)
    assert not (set(scoped["reshoot_shots"]) & left_out), scoped
    assert scoped["state"] == "REVIEW_PENDING", scoped                      # goes to a person, as a real inspection would; nothing asks for the engine bay


def test_demo_scope_endpoint_rules(monkeypatch):
    cid, hdr = fresh_case("demo-clean-0001")
    a = client.post(f"/api/cases/{cid}/attempts", headers=hdr).json()
    path = f"/api/demo/attempts/{a['attempt_id']}/scope"
    r = client.post(path, headers=hdr, json={"exterior_only": True})
    assert r.status_code == 200 and len(r.json()["required_shots"]) == 8 and "ENGINE_BAY" not in r.json()["required_shots"] and "ROOF_AND_GLASS" not in r.json()["required_shots"]
    assert client.get(f"/api/cases/{cid}/status", headers=hdr).status_code == 200
    assert client.post(path, headers=hdr, json={"exterior_only": False}).json()["required_shots"] == []     # back to the full inspection
    cid2, hdr2 = fresh_case("demo-dent-0002")
    assert client.post(path, headers=hdr2, json={"exterior_only": True}).status_code == 404                # another customer's attempt
    assert client.post(path, json={"exterior_only": True}).status_code == 401
    monkeypatch.setenv("PS03_DEMO_MODE", "0")
    assert client.post(path, headers=hdr, json={"exterior_only": True}).status_code == 404                 # never outside demo mode


def test_the_demo_3d_scan_reaches_the_reviewer_and_the_decision_comes_back():
    from app import auth
    customer = auth.make_case_token("DEMO-0001")
    sent = client.post("/api/demo/case/DEMO-0001/send-scan", headers={"Authorization": f"Bearer {customer}"}).json()
    reviewer = {"Authorization": f"Bearer {auth.reviewer_token()}"}
    row = next(r for r in client.get("/api/review/cases", headers=reviewer).json() if r["case_id"] == sent["case_id"])
    assert row["state"] == "REVIEW_PENDING" and row["vehicle"].startswith("Kia Sonet") and row["inference_status"] == "fixture" and row["finalized_at"]
    detail = client.get(f"/api/review/attempts/{row['attempt_id']}", headers=reviewer).json()
    assert len(detail["findings"]) == 4 and {f["provenance"] for f in detail["findings"]} == {"FIXTURE"}
    r = client.post(f"/api/review/attempts/{row['attempt_id']}/decision", headers=reviewer,
                    json={"decision": "REJECT", "reason": "Damage must be seen in person", "expected_revision": row["revision"]})
    assert r.status_code == 200, r.text
    seen = client.get(f"/api/cases/{sent['case_id']}/status", headers={"Authorization": f"Bearer {sent['token']}"}).json()
    assert seen["decision"] == "REJECT" and "in person" not in str(seen)
