"""Day 4: the four fraud checks, re-shoot and surveyor handoff, reviewer rules, customer-safe copy."""
import json
import re

import pytest

from app import fraud, pipeline, workflow
from app.main import app, db
from app.schemas import (DamageFinding, DamageType, FraudPattern, FraudSignal, ObservationState, Panel, Provenance, ShotCode)
from app.vision.base import FrameInput, ProviderResult, ViewCheck
from conftest import scene_png, text_png
from test_api import FRD, REV, client, decide, detail, fresh_case, submit

NEUTRAL = "Thank you. A surveyor will contact you to complete the inspection in person."
FORBIDDEN = re.compile(r"\b(fraud\w*|suspect\w*|moir\w*|replay\w*|mismatch\w*|old video|conceal\w*|tamper\w*|fake|reject\w*|screen record\w*)\b", re.I)


def customer_surface(cid, hdr) -> str:
    """Everything a customer can read or see in a URL for this case."""
    parts = [json.dumps(client.get(f"/api/cases/{cid}/status", headers=hdr).json()),
             json.dumps(client.get(f"/api/cases/{cid}/notifications", headers=hdr).json())]
    parts += [r["text"] for r in db.list("outbox") if r["case_id"] == cid]
    return " ".join(parts)


def signals(aid, h=FRD):
    return detail(aid, h)["fraud_signals"]


# ------------------------------------------------------------------ 1a. wrong vehicle
def test_wrong_vehicle_signal_keeps_frames_and_identity_reads_and_is_neutral_for_the_customer(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    sig = [s for s in signals(a["attempt_id"]) if s["pattern"] == "VEHICLE_MISMATCH"]
    assert sig and sig[0]["credible"] and {e["shot_code"] for e in sig[0]["evidence"]} == {"FRONT", "REAR", "CHASSIS_NUMBER"}
    assert "HR00AB4508" in sig[0]["detail"] and "281296" in sig[0]["detail"]
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["workflow"] == "FRAUD_DESK" and d["decision"]["recommendation"] == "REJECT" and d["decision"]["confirmed"] is False
    surface = customer_surface(cid, hdr)
    assert NEUTRAL in surface and not FORBIDDEN.search(surface)
    rv = detail(a["attempt_id"], REV)
    assert rv["fraud_signals"] == [] and rv["decision"]["workflow"] == "ESCALATED" and "FRAUD" not in json.dumps(rv["decision"])   # reviewers see no fraud material


# ------------------------------------------------------------------ 1b. old video (staging data only)
def test_old_video_from_controlled_staging_data_goes_to_fraud_desk_with_the_metadata_saved(clip, monkeypatch):
    monkeypatch.setenv("PS03_STAGING_FIXTURES", "1")
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, device={"staging_capture_age_hours": 85})
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["workflow"] == "FRAUD_DESK" and any("OLD_VIDEO" in r for r in d["decision"]["reasons"])
    old = [s for s in d["fraud_signals"] if s["pattern"] == "OLD_VIDEO"][0]
    assert old["provenance"] == "STAGING_FIXTURE" and old["credible"] and "85" in old["detail"]
    md = d["capture_metadata"]
    assert md["age_hours"] == 85 and "STAGING_FIXTURE" in md["source"] and md["attempt_issued_at"] and md["received_at"]
    assert not FORBIDDEN.search(customer_surface(cid, hdr))


def test_live_capture_ignores_the_staging_override_and_a_fresh_recording_is_not_old(clip, monkeypatch):
    monkeypatch.delenv("PS03_STAGING_FIXTURES", raising=False)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, device={"staging_capture_age_hours": 85})      # a customer cannot self-declare an old video into the flow
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["workflow"] != "FRAUD_DESK" and not [s for s in d["fraud_signals"] if s["pattern"] == "OLD_VIDEO" and s["credible"]]


def test_old_video_rule_boundaries_72_hours():
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    issued = now - timedelta(minutes=5)
    ok = fraud.old_video(issued, now, now - timedelta(hours=72), None, [])
    assert ok[1] is None or not ok[1].credible                      # exactly 72 h is not over the limit
    over = fraud.old_video(issued, now, now - timedelta(hours=72.5), None, [])
    assert over[1] is not None and over[1].credible
    weak = fraud.old_video(issued, now, now - timedelta(hours=2), None, [])    # predates the session but recent: weak only
    assert weak[1] is not None and not weak[1].credible


# ------------------------------------------------------------------ 1c. screen replay
def test_screen_replay_needs_two_kinds_of_artefact(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, exterior=lambda c: scene_png(moire=True, bezel=True))
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["workflow"] == "FRAUD_DESK" and any("SCREEN_RECORDING" in r for r in d["decision"]["reasons"])
    sig = [s for s in d["fraud_signals"] if s["pattern"] == "SCREEN_RECORDING"][0]
    assert sig["credible"] and len(sig["evidence"]) >= 2
    assert d["capture_metadata"]["screen_replay"]["kinds_with_2plus_frames"] == ["moire", "screen_edge"]
    assert not FORBIDDEN.search(customer_surface(cid, hdr))


def test_a_grille_like_pattern_alone_is_a_weak_signal_and_does_not_route(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, exterior=lambda c: scene_png(moire=True))
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["workflow"] != "FRAUD_DESK"
    weak = [s for s in d["fraud_signals"] if s["pattern"] == "SCREEN_RECORDING"]
    assert weak and not weak[0]["credible"]                           # kept for the fraud desk, but it cannot confirm replay


def test_clean_scenes_raise_no_screen_signal(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, exterior=lambda c: scene_png())
    assert not [s for s in signals(a["attempt_id"]) if s["pattern"] == "SCREEN_RECORDING"]


# ------------------------------------------------------------------ 1d. concealed damage
def _dent_on_front_left(monkeypatch):
    from app.vision import fixture
    orig = fixture.FixtureProvider.analyze_frame

    def patched(self, frame: FrameInput) -> ProviderResult:
        res = orig(self, frame)
        if frame.shot_code is ShotCode.FRONT_LEFT_45:
            from app.vision.base import build_finding
            res.findings = [f for f in res.findings if f.panel is not Panel.LEFT_FRONT_DOOR] + [build_finding(
                frame, provider="fixture", model_id="fixture-v1", provenance=Provenance.FIXTURE, panel=Panel.LEFT_FRONT_DOOR,
                state=ObservationState.POSSIBLE_DENT, confidence=0.5, bbox={"x": .3, "y": .4, "w": .2, "h": .2}, rationale="test", severity=1)]
        return res
    monkeypatch.setattr(fixture.FixtureProvider, "analyze_frame", patched)


def test_skipped_angle_next_to_visible_damage_is_concealment_and_gets_a_targeted_reshoot(clip, monkeypatch):
    _dent_on_front_left(monkeypatch)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"LEFT_SIDE"})
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["recommendation"] == "RESHOOT" and d["decision"]["workflow"] == "NONE"      # a re-shoot, not a reject
    assert "FRAUD_PATTERN_DAMAGE_CONCEALED" in d["decision"]["reasons"]
    sig = [s for s in d["fraud_signals"] if s["pattern"] == "DAMAGE_CONCEALED"][0]
    assert "LEFT_FRONT_DOOR" in sig["detail"] and {e["shot_code"] for e in sig["evidence"]} & {"FRONT_LEFT_45"}
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["reshoot_shots"] == ["LEFT_SIDE"] and "left side" in st["message"].lower() and "every listed angle" in st["message"].lower()
    assert not FORBIDDEN.search(customer_surface(cid, hdr))


def test_a_lone_skipped_angle_is_an_ordinary_missing_shot_not_concealment(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"REAR_RIGHT_45"})
    d = detail(a["attempt_id"], FRD)
    assert d["decision"]["recommendation"] == "RESHOOT" and not [s for s in d["fraud_signals"] if s["pattern"] == "DAMAGE_CONCEALED"]


def test_same_angle_omitted_twice_is_concealment_and_then_goes_to_the_surveyor(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a1, _ = submit(clip, cid, hdr, skip={"RIGHT_SIDE"})
    a2, _ = submit(clip, cid, hdr, only={"RIGHT_SIDE"}, skip={"RIGHT_SIDE"})
    d = detail(a2["attempt_id"], FRD)
    assert [s for s in d["fraud_signals"] if s["pattern"] == "DAMAGE_CONCEALED" and "two submissions" in s["detail"]]
    assert d["decision"]["workflow"] == "SURVEYOR"


# ------------------------------------------------------------------ GPS advisory
def test_missing_gps_is_advisory_only(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"], FRD)
    assert "GPS_NOT_AVAILABLE" in d["decision"]["advisories"]
    assert d["decision"]["workflow"] != "FRAUD_DESK" and not any(s["credible"] for s in d["fraud_signals"])


# ------------------------------------------------------------------ 2. re-shoot, surveyor, replacements
def test_second_quality_failure_creates_exactly_one_surveyor_task_and_one_message(clip):
    cid, hdr = fresh_case("demo-dent-0002")
    a1, _ = submit(clip, cid, hdr, chassis=None)                           # first failure: one reshoot message
    a2, _ = submit(clip, cid, hdr, only={"CHASSIS_NUMBER"}, chassis=None)   # second failure: surveyor
    d2 = detail(a2["attempt_id"])
    assert d2["decision"]["workflow"] == "SURVEYOR"
    tasks = [t for t in db.list("tasks") if t["case_id"] == cid]
    assert len(tasks) == 1 and tasks[0]["kind"] == "SURVEYOR" and tasks[0]["status"] == "OPEN"
    # replays and repeated hooks do not create another task or message
    workflow.after_analysis(db, pipeline.Attempt(**db.get("attempts", a2["attempt_id"])))
    workflow.after_analysis(db, pipeline.Attempt(**db.get("attempts", a2["attempt_id"])))
    assert len([t for t in db.list("tasks") if t["case_id"] == cid]) == 1
    kinds = sorted(r["kind"] for r in db.list("outbox") if r["case_id"] == cid)
    assert kinds == ["RESHOOT_REQUEST", "SURVEYOR_NOTICE"]
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["state"] == "SURVEY_REQUIRED" and "surveyor will contact you" in st["message"].lower() and not FORBIDDEN.search(customer_surface(cid, hdr))
    assert client.post(f"/api/cases/{cid}/attempts", headers=hdr).status_code == 409        # no third attempt
    assert any(t["task_id"].startswith("task_") for t in client.get("/api/review/tasks", headers=REV).json())


def test_reshoot_message_lists_every_issue_once_and_names_only_affected_angles(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"LEFT_SIDE"}, rear=None, chassis=None)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert set(st["reshoot_shots"]) == {"LEFT_SIDE", "REAR", "CHASSIS_NUMBER"} and st["full_redo"] is False
    m = st["message"].lower()
    assert "left side" in m and "rear number plate" in m and "chassis" in m
    assert len([r for r in db.list("outbox") if r["case_id"] == cid]) == 1


def test_replacement_clip_links_to_the_new_attempt_and_kept_evidence_stays_linked_to_the_old(clip):
    cid, hdr = fresh_case("demo-dent-0002")
    a1, _ = submit(clip, cid, hdr, rear=None)
    a2, _ = submit(clip, cid, hdr, only={"REAR"}, rear="BR 11 GW 3169")
    d1, d2 = detail(a1["attempt_id"]), detail(a2["attempt_id"])
    assert d2["replaces"]["REAR"]["attempt_id"] == a1["attempt_id"] and d2["replaces"]["REAR"]["recording_media_id"] == d1["recording_media_id"]
    assert set(d2["carried_shots"].values()) == {a1["attempt_id"]} and "REAR" not in d2["carried_shots"] and len(d2["carried_shots"]) == 11
    medias = {e["media_id"] for f in d2["findings"] for e in f["evidence"]}
    assert medias <= {d1["recording_media_id"], d2["recording_media_id"]}
    assert d1["recording_media_id"] != d2["recording_media_id"]


# ------------------------------------------------------------------ priority: missing angle + severe
def test_missing_angle_plus_severe_damage_reshoots_first_through_the_api(clip, monkeypatch):
    orig = pipeline.build_observations

    def patched(*a, **k):
        o = orig(*a, **k)
        o.damage.append(DamageFinding(panel=Panel.WINDSHIELD, damage_type=DamageType.CRACK, severity=3, provenance=Provenance.FIXTURE))
        return o
    monkeypatch.setattr(pipeline, "build_observations", patched)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"REAR"})
    d = detail(a["attempt_id"])
    assert d["decision"]["recommendation"] == "RESHOOT" and d["decision"]["workflow"] == "NONE"
    assert [x["panel"] for x in d["decision"]["damage_register"]] == ["WINDSHIELD"]       # kept for staff
    assert "repair" not in client.get(f"/api/cases/{cid}/status", headers=hdr).json()["message"].lower()


# ------------------------------------------------------------------ 3. reviewer rules and duplicates
def _severe(monkeypatch):
    orig = pipeline.build_observations

    def patched(*a, **k):
        o = orig(*a, **k)
        o.damage.append(DamageFinding(panel=Panel.WINDSHIELD, damage_type=DamageType.CRACK, severity=3, provenance=Provenance.FIXTURE))
        return o
    monkeypatch.setattr(pipeline, "build_observations", patched)


def test_severity_3_repair_decision_stays_with_inspection_reviewers(clip, monkeypatch):
    _severe(monkeypatch)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    rev = detail(a["attempt_id"])["case_revision"]
    assert detail(a["attempt_id"])["decision"]["workflow"] == "REVIEWER_CONFIRM_REJECT"
    assert decide(a["attempt_id"], rev, "REJECT", h=FRD).status_code == 403
    ok = decide(a["attempt_id"], rev, "REJECT", reason="windscreen crack in the driver line of sight")
    assert ok.status_code == 200
    assert "repair" in client.get(f"/api/cases/{cid}/status", headers=hdr).json()["message"].lower()


def test_repeated_decision_and_override_do_not_duplicate_decisions_audit_or_messages(clip, monkeypatch):
    _severe(monkeypatch)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    aid = a["attempt_id"]
    rev = detail(aid)["case_revision"]
    r1 = decide(aid, rev, "REJECT", reason="repair first, windscreen crack")
    r2 = decide(aid, rev, "REJECT", reason="repair first, windscreen crack")          # double click / retry
    assert r1.status_code == 200 and r2.status_code == 200 and r2.json().get("idempotent_replay") is True
    assert decide(aid, rev, "APPROVE_WITH_EXCLUSIONS", reason="changed my mind").status_code in (409, 422)   # an override cannot stack
    d = detail(aid)
    assert len([e for e in d["audit"] if e["event"] == "HUMAN_DECISION"]) == 1
    msgs = [r for r in db.list("outbox") if r["case_id"] == cid and r["kind"] == "DECISION_CONFIRMED"]
    assert len(msgs) == 1


def test_fraud_confirmation_sends_only_the_fixed_neutral_copy_once(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    aid = a["attempt_id"]
    rev = detail(aid, FRD)["case_revision"]
    assert decide(aid, rev, "REJECT", h=FRD, reason="plate and chassis both differ from the record").status_code == 200
    decide(aid, rev, "REJECT", h=FRD, reason="plate and chassis both differ from the record")
    texts = [r["text"] for r in db.list("outbox") if r["case_id"] == cid]
    assert set(texts) == {NEUTRAL} and len([r for r in db.list("outbox") if r["case_id"] == cid and r["kind"] == "FRAUD_REFERRAL_NOTICE"]) == 1
    # the staff audit for a reviewer-role user shows no fraud detail
    audit = client.get(f"/api/review/cases/{cid}/audit", headers=REV).json()
    assert "FRAUD" not in json.dumps(audit) and all(t["internal_reasons"] == ["RESTRICTED"] for t in audit["tasks"])
    assert "FRAUD_REFERRAL_NOTICE" in json.dumps(client.get(f"/api/review/cases/{cid}/audit", headers=FRD).json())


def test_outbox_refuses_internal_vocabulary():
    with pytest.raises(ValueError):
        workflow.enqueue(db, "C", "A", "TEST", "We suspect fraud on your vehicle")
    assert workflow.enqueue(db, "C", "A", "TEST2", "Roof and windscreen need to be shown again.")["status"] == "queued"   # 'windscreen' is fine


def test_evidence_urls_carry_no_case_reasons(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    rec = detail(a["attempt_id"], FRD)["recording_media_id"]
    url = client.post(f"/api/review/evidence/{rec}/signed-url", headers=FRD).json()["url"]
    assert not FORBIDDEN.search(url) and "sig=" in url
