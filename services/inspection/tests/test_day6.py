"""Day 6 regression tests: seekable playback derivative, and rehearsal-found issues."""
import subprocess

import pytest

from app import media
from app.main import db, storage
from conftest import frame_png
from test_api import REV, client, detail, fresh_case, submit


def test_media_recorder_style_webm_has_no_duration_but_the_derivative_does(live_webm, tmp_path):
    assert media.declared_duration_ms(live_webm) is None                      # what a browser MediaRecorder file looks like
    out = tmp_path / "pb.webm"
    assert media.make_playback(live_webm, out, "video/webm") is not None
    assert abs(media.declared_duration_ms(out) - 60000) < 500 and out.stat().st_size > 0


def test_a_playback_derivative_is_created_and_the_original_stays_byte_identical(live_webm):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(live_webm, cid, hdr, video=live_webm.read_bytes(), mime="video/webm")
    d = detail(a["attempt_id"])
    assert d["playback_media_id"] and d["playback_media_id"] != d["recording_media_id"]
    info = d["capture_metadata"].get("playback_derivative") or detail(a["attempt_id"], {"Authorization": "Bearer test-fraud-token-not-real"})["capture_metadata"]["playback_derivative"]
    assert info["used"] is True and info["original_declared_duration_ms"] is None and abs(info["declared_duration_ms"] - 60000) < 500
    orig = client.get(f"/api/evidence/{d['recording_media_id']}", headers=REV).content
    assert orig == live_webm.read_bytes()                                       # untouched
    pb = client.get(f"/api/evidence/{d['playback_media_id']}", headers=REV)
    assert pb.status_code == 200 and pb.headers["content-type"].startswith("video/webm")
    assert client.get(f"/api/evidence/{d['playback_media_id']}").status_code == 403            # same access rules as the original
    kinds = {m["media_id"]: m["kind"] for m in d["media"]}
    assert kinds[d["playback_media_id"]] == "playback" and kinds[d["recording_media_id"]] == "recording"


def test_the_derivative_keeps_the_same_timeline_so_a_finding_timestamp_opens_the_same_frame(live_webm, tmp_path):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(live_webm, cid, hdr, video=live_webm.read_bytes(), mime="video/webm")
    d = detail(a["attempt_id"])
    ev = [f for f in d["findings"] if f["state"] == "POSSIBLE_DENT"][0]["evidence"][0]
    pb = tmp_path / "pb.webm"
    pb.write_bytes(client.get(f"/api/evidence/{d['playback_media_id']}", headers=REV).content)
    still = frame_png(live_webm, 13000)                                          # LEFT_SIDE is captured at 13 s in the helper
    chk = media.verify_timestamp(pb, still, ev["timestamp_ms"], 60000)
    assert chk["verified"] and abs(chk["verified_offset_ms"] - ev["timestamp_ms"]) <= 400


def test_a_failed_remux_falls_back_to_the_original_without_breaking_review(clip, monkeypatch):
    monkeypatch.setattr(media, "make_playback", lambda *a, **k: None)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    assert d["playback_media_id"] is None and d["recording_media_id"] and d["state"] == "REVIEW_PENDING"
    assert client.get(f"/api/evidence/{d['recording_media_id']}", headers=REV).status_code == 200


def test_a_derivative_whose_timeline_differs_is_rejected(clip, monkeypatch):
    real = media.verify_timestamp
    calls = {"n": 0}

    def shifted(recording, still, offset_ms, duration_ms, **k):
        r = real(recording, still, offset_ms, duration_ms, **k)
        if "playback" in str(recording):
            r = {**r, "verified_offset_ms": r["verified_offset_ms"] + 2000}
        return r
    monkeypatch.setattr(media, "verify_timestamp", shifted)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"], {"Authorization": "Bearer test-fraud-token-not-real"})
    assert d["playback_media_id"] is None and d["capture_metadata"]["playback_derivative"]["used"] is False


def test_device_ledger_accepts_a_reviewer_playing_the_derivative():
    import corroborate_device as cd
    from test_day5 import GOOD_LOG, fake_attempt
    a, u, m = fake_attempt(plays=False)
    a["playback_media_id"] = "m_pb"
    a["audit"].append({"event": "EVIDENCE_ACCESS", "kind": "playback", "media_id": "m_pb", "at": "2026-11-12T10:05:00+00:00"})
    log = GOOD_LOG.replace("/api/evidence/m_x1", "/api/evidence/m_pb")
    assert cd.evaluate_attempt(a, u, m, log)["verified"]
