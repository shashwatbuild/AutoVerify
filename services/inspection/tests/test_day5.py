"""Day 5 tooling tests. Hand-built data here tests the TOOLS (validators, scorer, corroboration). It is not a result."""
import json
from pathlib import Path

import pytest

import corroborate_device as cd
import real_inference as ri
import video_benchmark as vb
from test_api import REV, client, detail, fresh_case, submit


# ---------------------------------------------------------------- evidence playback audit
def test_reviewer_playback_is_audited_once_and_range_continuations_are_not(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    rec = detail(a["attempt_id"])["recording_media_id"]
    client.get(f"/api/evidence/{rec}", headers={**REV, "Range": "bytes=0-99"})
    client.get(f"/api/evidence/{rec}", headers={**REV, "Range": "bytes=100-199"})      # a seek continuation: not a new view
    client.get(f"/api/evidence/{rec}", headers={**REV, "Range": "bytes=0-99"})          # within 30 s: de-duplicated
    ev = [e for e in detail(a["attempt_id"])["audit"] if e["event"] == "EVIDENCE_ACCESS"]
    assert len(ev) == 1 and ev[0]["kind"] == "recording" and ev[0]["via"] == "bearer" and ev[0]["media_id"] == rec
    assert client.get(f"/api/evidence/{rec}").status_code == 403                         # no credentials: refused and not audited
    assert len([e for e in detail(a["attempt_id"])["audit"] if e["event"] == "EVIDENCE_ACCESS"]) == 1


def test_finalize_records_the_requesting_user_agent(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    fin = [e for e in detail(a["attempt_id"])["audit"] if e["event"] == "FINALIZED_UPLOAD"][0]
    assert "request_ua" in fin and fin["via"] == "single_file"


# ---------------------------------------------------------------- device corroboration
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"
ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def fake_attempt(ua=IPHONE, synthetic=False, mobile=True, shots=12, plays=True, upload=True, decoded=29000):
    aid, uid, mid = "a_x1", "u_x1", "m_x1"
    marks = [{"method": "auto_hold", "shot_code": f"S{i}"} for i in range(shots)]
    audit = [{"event": "FINALIZED_UPLOAD", "at": "2026-11-12T10:00:00+00:00"}]
    if plays:
        audit.append({"event": "EVIDENCE_ACCESS", "kind": "recording", "media_id": mid, "at": "2026-11-12T10:05:00+00:00"})
    att = {"attempt_id": aid, "case_id": "DEMO-0003", "upload_id": uid if upload else None, "recording_media_id": mid, "decoded_duration_ms": decoded,
           "timestamp_checks": {"f": {"verified": True}}, "audit": audit,
           "manifest": {"mime_type": "video/mp4", "marks": marks, "device": {"ua": ua, "mobile": mobile, "synthetic_stream": synthetic}}}
    return att, {uid: {"status": "complete", "sha256": "abc"}}, {mid: {"sha256": "abc"}}


GOOD_LOG = ('"POST /api/attempts/a_x1/finalize HTTP/1.1" 200\n"PUT /api/uploads/u_x1/chunks/0 HTTP/1.1" 200\n"PUT /api/uploads/u_x1/chunks/1 HTTP/1.1" 200\n'
            '"POST /api/uploads/u_x1/complete HTTP/1.1" 200\n"GET /api/evidence/m_x1?exp=1&sig=2 HTTP/1.1" 206\n')


def test_ua_classification():
    assert cd.classify(IPHONE) == "iOS (iPhone Safari)" and cd.classify(ANDROID) == "Android (Chrome)" and cd.classify(DESKTOP) == "other"


def test_a_complete_corroborated_iphone_attempt_is_verified():
    a, u, m = fake_attempt()
    res = cd.evaluate_attempt(a, u, m, GOOD_LOG)
    assert res["verified"] and res["platform"] == "iOS (iPhone Safari)" and res["log"]["chunk_puts_200"] == 2
    led = cd.ledger([a], u, m, GOOD_LOG)
    assert led["platforms"]["iOS (iPhone Safari)"]["status"] == "VERIFIED" and led["platforms"]["Android (Chrome)"]["status"] == "PENDING"


@pytest.mark.parametrize("kw,needle", [
    (dict(synthetic=True), "synthetic"), (dict(mobile=False, ua=DESKTOP), "not a mobile"), (dict(shots=9), "9 of 12"),
    (dict(plays=False), "no reviewer playback"), (dict(upload=False), "no completed resumable upload"), (dict(decoded=None), "could not decode"), (dict(ua=""), "no user agent")])
def test_each_missing_requirement_keeps_a_device_pending(kw, needle):
    a, u, m = fake_attempt(**kw)
    res = cd.evaluate_attempt(a, u, m, GOOD_LOG)
    assert not res["verified"] and any(needle in x for x in res["missing"])


def test_the_server_log_must_agree_with_the_store():
    a, u, m = fake_attempt()
    assert any("log not supplied" in x for x in cd.evaluate_attempt(a, u, m, None)["missing"])
    assert any("no successful evidence GET" in x for x in cd.evaluate_attempt(a, u, m, GOOD_LOG.replace("206", "404"))["missing"])
    bad = cd.evaluate_attempt(a, u, {"m_x1": {"sha256": "zzz"}}, GOOD_LOG)
    assert any("checksum" in x for x in bad["missing"])


# ---------------------------------------------------------------- benchmark validator
def vid(i, vehicle, split="scored", **over):
    v = {"video_id": f"V{i}", "vehicle_id": vehicle, "split": split, "stratum": "genuine_daylight", "source": {"attempt_id": f"a_{i}"},
         "consent": {"ref": "C-1", "owner": "o", "date": "2026-11-12"}, "device": {"platform": "p", "synthetic_stream": False},
         "expected_decision": "APPROVE_WITH_EXCLUSIONS", "expected_fraud_pattern": "NONE",
         "damage": [{"panel": "REAR_BUMPER", "type": "SCRATCH", "severity": 1, "interval_ms": [1000, 4000], "timestamp_ms": 2000}],
         "annotators": ["a", "b"], "adjudicated": True}
    v.update(over)
    return v


def run_manifest(tmp_path, videos):
    p = tmp_path / "m.json"
    p.write_text(json.dumps({"videos": videos}))
    return vb.run(p)


def test_empty_manifest_is_pending_with_the_full_shortfall(tmp_path):
    r = run_manifest(tmp_path, [])
    assert r["usable_total"] == 0 and r["shortfall_to_target"] == 30 and r["status"].startswith("PENDING")


def test_template_synthetic_unconsented_and_unadjudicated_entries_are_not_counted(tmp_path):
    vids = [vid(1, "A", template=True), vid(2, "B", device={"synthetic_stream": True}), vid(3, "C", consent={}),
            vid(4, "D", adjudicated=False), vid(5, "E", damage=[{"panel": "NOPE", "type": "DENT", "severity": 1, "interval_ms": [0, 1], "timestamp_ms": 0}]), vid(6, "F")]
    r = run_manifest(tmp_path, vids)
    assert r["usable_total"] == 1 and len(r["ineligible_entries"]) == 5


def test_the_same_vehicle_in_dev_and_scored_is_a_split_problem_and_excluded_from_scoring(tmp_path):
    r = run_manifest(tmp_path, [vid(1, "CAR-A", split="dev"), vid(2, "CAR-A", split="scored"), vid(3, "CAR-B", split="scored")])
    assert any("CAR-A" in p for p in r["split_problems"])
    assert r["scored_usable"] == 1 and r["dev_usable"] == 0          # the leaking car is dropped from both sides


def test_timestamp_must_sit_inside_the_annotated_interval():
    assert vb.validate_entry(vid(1, "A")) == []
    bad = vid(1, "A", damage=[{"panel": "REAR_BUMPER", "type": "SCRATCH", "severity": 1, "interval_ms": [1000, 4000], "timestamp_ms": 9000}])
    assert vb.validate_entry(bad)


# ---------------------------------------------------------------- real-inference scorer
def finding(panel, state, ts=2000, verified=True, frame="f1"):
    ev = [{"frame_id": frame, "timestamp_ms": ts, "timestamp_verified": verified}] if state in ("DENT_FOUND", "POSSIBLE_DENT") else []
    return {"panel": panel, "state": state, "evidence": ev}


def test_scorer_counts_tp_fp_links_uncertainty_and_cost():
    entry = vid(1, "A", damage=[{"panel": "LEFT_FRONT_DOOR", "type": "DENT", "severity": 1, "interval_ms": [1000, 4000], "timestamp_ms": 2000}])
    att = {"findings": [finding("LEFT_FRONT_DOOR", "DENT_FOUND", ts=2500), finding("BONNET", "POSSIBLE_DENT", ts=30000), finding("ROOF", "UNABLE_TO_VERIFY")],
           "frame_media_ids": {"f1": "m"}, "audit": [{"event": "FINALIZED_UPLOAD", "at": "2026-11-12T10:00:00+00:00"}, {"event": "ANALYSIS_COMPLETE", "at": "2026-11-12T10:00:40+00:00"}]}
    usage = {"calls": [{"latency_s": 10.0, "promptTokenCount": 1000, "candidatesTokenCount": 100, "thoughtsTokenCount": 900}]}
    s = ri.score_entry(entry, att, usage)
    assert s["strict"] == {"tp": 1, "fp": 0, "fn": 0} and s["inclusive"]["fp"] == 1 and s["fp_on_clean_panels_inclusive"] == 1
    assert s["minor_dents"] == 1 and s["minor_dents_found_inclusive"] == 1
    assert s["links"] == {"total": 2, "valid": 2, "correct": 1}          # the BONNET link is valid but matches no annotated dent
    assert s["analysis_wall_s"] == 40 and s["tokens_in"] == 1000 and s["tokens_out"] == 1000
    p = ri.pool([s])
    assert p["dent_strict"]["precision"] == 1.0 and p["evidence_links"]["correct_rate"] == 0.5 and p["cost_usd"] is None


def test_an_unverified_timestamp_is_not_a_valid_evidence_link():
    entry = vid(1, "A", damage=[{"panel": "LEFT_FRONT_DOOR", "type": "DENT", "severity": 1, "interval_ms": [1000, 4000], "timestamp_ms": 2000}])
    att = {"findings": [finding("LEFT_FRONT_DOOR", "DENT_FOUND", verified=False)], "frame_media_ids": {"f1": "m"}, "audit": []}
    assert ri.score_entry(entry, att, None)["links"] == {"total": 1, "valid": 0, "correct": 0}


def test_fixture_and_blocked_attempts_never_enter_the_real_inference_report(tmp_path, monkeypatch):
    data = tmp_path / "docs"
    (data / "attempts").mkdir(parents=True)
    base = {"findings": [], "frame_media_ids": {}, "audit": []}
    (data / "attempts" / "a_fix.json").write_text(json.dumps({**base, "inference_status": "fixture"}))
    (data / "attempts" / "a_blk.json").write_text(json.dumps({**base, "inference_status": "blocked"}))
    (data / "attempts" / "a_real.json").write_text(json.dumps({**base, "inference_status": "real", "findings": [finding("ROOF", "NO_DENT_VISIBLE")]}))
    man = tmp_path / "manifest.json"
    man.write_text(json.dumps({"videos": [vid(1, "A", source={"attempt_id": "a_fix"}), vid(2, "B", source={"attempt_id": "a_blk"}), vid(3, "C", source={"attempt_id": "a_real"})]}))
    monkeypatch.setenv("PS03_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(vb, "MANIFEST", man)
    res = ri.run()
    assert res["status"] == "MEASURED" and res["scored_with_real_inference"] == 1
    assert {s["why"].split("=")[1].split(" ")[0] for s in res["skipped"]} == {"fixture", "blocked"}


def test_with_nothing_to_measure_the_report_says_pending_and_names_the_dependency(tmp_path, monkeypatch):
    man = tmp_path / "manifest.json"
    man.write_text(json.dumps({"videos": []}))
    monkeypatch.setattr(vb, "MANIFEST", man)
    res = ri.run()
    assert res["status"] == "PENDING" and "pooled" not in res and any("Scored real recordings" in b for b in res["blocked_by"])
