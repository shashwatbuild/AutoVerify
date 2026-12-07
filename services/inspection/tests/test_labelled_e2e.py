"""Real labelled photos -> the app's actual manual-capture API -> background job -> the REAL ONNX model -> findings.

Checks the plumbing only (identity, mapping, storage, outcomes). It does not measure accuracy: see evaluation/detector_eval.py.
Skipped when the checkpoint or the third-party labelled photos are not installed. No network, nothing external is called.
"""
import hashlib
import io
import json
import subprocess
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import auth
from app.main import app, db
from app.media import FFMPEG
from app.schemas import Case
from app.vision import panelpilot

ROOT = Path(__file__).resolve().parents[3]
MODEL = ROOT / "services/inspection/var/models/panelpilot-yolo11m.onnx"
IMAGES = ROOT / "benchmark/external/car-damages/File1/img"
def installed_model_is_the_pinned_one(path) -> bool:
    """These tests prove behaviour of the PINNED checkpoint. A different file on this machine (for example the previous model, or an ONNX exported by another toolchain)
    would be refused by the app itself, so the tests skip with a reason instead of failing on something that is not a code fault."""
    import hashlib
    from app.vision import panelpilot
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == panelpilot.expected_sha256()


pytestmark = pytest.mark.skipif(not installed_model_is_the_pinned_one(MODEL) or not IMAGES.is_dir(), reason="the pinned PanelPilot checkpoint or the labelled photos are not installed on this machine")
client = TestClient(app)
VIEWS = ["LEFT_SIDE", "RIGHT_SIDE", "FRONT_LEFT_45", "REAR_RIGHT_45"]   # views without a plate: the placeholder video has no number plate


def landscape_photos(n):
    """First n landscape labelled photos with a usable size. The dataset is mostly PNG; the upload API takes JPEG only, so PNGs are
    re-encoded once here (quality 95). What the test then sends is the 'original' for the byte-identity checks."""
    found = []
    for path in sorted(IMAGES.iterdir()):
        with Image.open(path) as im:
            if im.width <= im.height or min(im.size) < 480 or im.getexif().get(0x0112, 1) in (5, 6, 7, 8):
                continue
            if im.format == "JPEG":
                data = path.read_bytes()
            else:
                buf = io.BytesIO(); im.convert("RGB").save(buf, "JPEG", quality=95); data = buf.getvalue()
            found.append((path.name, data, im.size))
        if len(found) == n:
            break
    return found


def metadata(capture_id, shot, size):
    return dict(capture_id=capture_id, requested_shot=shot, target_id=f"{shot}:overview", classification="overview", purpose="overview", panel=None,
                captured_at="2026-11-15T10:00:00Z", video_offset_ms=500, section_offset_ms=500, width=size[0], height=size[1],
                quality={"luma": .5, "sharp": 100, "glare": 0, "clipped": 0, "dark": 0, "flow": .01}, quality_passed=True,
                verification_method="user_confirmed", heuristic_view_match=None, trigger="manual", source="image_capture",
                region={"x": 0, "y": 0, "w": 1, "h": 1}, replaces_capture_id=None, model_id=None)


@pytest.fixture(autouse=True)
def synthetic_video_is_not_a_screen(monkeypatch):
    """The 3 s clip is a generated test signal that rides along with each photo (the app records video too). It is not a phone screen recording."""
    monkeypatch.setattr("app.fraud.moire_score", lambda data: 0.0)
    monkeypatch.setattr("app.fraud.screen_edge", lambda data: False)


@pytest.fixture
def short_clip(tmp_path):
    clip = tmp_path / "scan.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc2=duration=3:size=320x240:rate=5", "-pix_fmt", "yuv420p", str(clip)], check=True)
    return clip.read_bytes()


def test_every_saved_photo_reaches_the_model_with_stable_identity(monkeypatch, short_clip):
    for knob in ("PS03_PANELPILOT_MODE", "PS03_PANELPILOT_CONF", "PS03_PANELPILOT_FLIP", "PS03_PANELPILOT_ENHANCE"):
        monkeypatch.delenv(knob, raising=False)
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(MODEL))
    photos = landscape_photos(len(VIEWS))
    assert len(photos) == len(VIEWS), "need four landscape JPEGs"
    cid = "lab-" + uuid.uuid4().hex[:10]
    db.put("cases", cid, Case(case_id=cid, invite_code=cid, plate_declared_masked="MH ** 1234", vehicle_label="Test car").model_dump(mode="json"))
    h = {"Authorization": "Bearer " + auth.make_case_token(cid)}
    aid = client.post(f"/api/cases/{cid}/attempts", headers=h).json()["attempt_id"]
    attempt = db.get("attempts", aid); attempt["required_shots"] = VIEWS; db.put("attempts", aid, attempt)
    path = f"/api/attempts/{aid}/scans"
    sent = {}
    for shot, (name, data, size) in zip(VIEWS, photos):
        capture_id = str(uuid.uuid4()); sent[shot] = {"capture_id": capture_id, "name": name, "sha": hashlib.sha256(data).hexdigest(), "size": size, "bytes": data}
        r = client.post(path, headers=h, data={"shot_code": shot, "request_id": str(uuid.uuid4()), "defer_analysis": "true", "photo_metadata": json.dumps([metadata(capture_id, shot, size)]),
                                              "capture_hints": json.dumps({"captureProtocol": "manual-single-v1"})},
                        files=[("video", ("scan.mp4", short_clip + bytes([len(shot)]))), ("photos", (capture_id + ".jpg", data, "image/jpeg"))])
        assert r.status_code == 202, r.text
        assert r.json()["status"] == "recorded"           # nothing is analysed until the user presses Analyze
    assert client.post(path + "/analyze", headers=h).status_code == 202
    jobs = {j["shot_code"]: j for j in client.get(path, headers=h).json()}
    assert set(jobs) == set(VIEWS)
    session = panelpilot._session(MODEL.resolve())
    from app.vision.base import FrameInput
    from app.schemas import ShotCode
    for shot in VIEWS:
        job, mine = jobs[shot], sent[shot]
        assert job["status"] == "complete", job["issues"]
        assert job["photo_model_input_count"] == 1 and job["damage_clearance"] is False
        assert job["ai_status"] == "complete" and job["frames_analyzed"] == 1
        assert job["model_info"]["sha256"] == panelpilot.SHA256 and job["model_info"]["processing"]["mode"] == "full"
        # one outcome row, tied to the capture that was sent
        rows = [o for o in job["image_outcomes"] if o.get("capture_id")]
        assert len(rows) == 1 and rows[0]["capture_id"] == mine["capture_id"] and rows[0]["status"] == "analysed"
        assert (rows[0]["image_width"], rows[0]["image_height"]) == mine["size"]
        # the stored ORIGINAL is byte-identical to what was sent (no re-encode, no enhanced copy over it)
        stored = client.get(f"{path}/{job['job_id']}/photos/{mine['capture_id']}", headers=h)
        assert stored.status_code == 200 and hashlib.sha256(stored.content).hexdigest() == mine["sha"]
        # findings are exactly the model's boxes for THIS photo, in original-image coordinates
        direct = panelpilot._infer(session, mine["bytes"], FrameInput("x", ShotCode(shot), mine["bytes"], "image/jpeg", "a", "m", 0, False, True))
        expected = sorted((d.damage_type, round(d.evidence.bbox.x, 5), round(d.evidence.bbox.y, 5), round(d.evidence.bbox.w, 5), round(d.evidence.bbox.h, 5)) for d in direct)
        got = sorted((e_label, round(e["bbox"]["x"], 5), round(e["bbox"]["y"], 5), round(e["bbox"]["w"], 5), round(e["bbox"]["h"], 5))
                     for f in job["findings"] for e_label in [f["label"]] for e in f["evidence"])
        assert got == expected
        assert all(0 <= v <= 1 for f in job["findings"] for v in f["bbox"].values())
        assert all(f["needs_review"] == (f["confidence"] < 0.9 or "UNVERIFIED_IMAGE_MATCH" in f["review_reasons"]) for f in job["findings"])
    # another customer cannot read these photos or jobs
    other = "lab-" + uuid.uuid4().hex[:10]
    db.put("cases", other, Case(case_id=other, invite_code=other, plate_declared_masked="MH ** 9999", vehicle_label="Other").model_dump(mode="json"))
    stranger = {"Authorization": "Bearer " + auth.make_case_token(other)}
    assert client.get(path, headers=stranger).status_code == 404
    first = jobs["LEFT_SIDE"]
    assert client.get(f"{path}/{first['job_id']}/photos/{sent['LEFT_SIDE']['capture_id']}", headers=stranger).status_code == 404
    # double tap on Analyze neither duplicates jobs nor re-runs finished ones
    assert client.post(path + "/analyze", headers=h).status_code == 202
    again = client.get(path, headers=h).json()
    assert len(again) == len(VIEWS) and {j["job_id"] for j in again} == {j["job_id"] for j in jobs.values()}
    assert all(j.get("retry_available") is not None for j in again)


def test_zero_detections_is_not_a_clearance_and_a_failed_model_is_not_zero(monkeypatch, short_clip):
    """A blank photo yields no boxes: the job completes but never claims the car is undamaged. A model that cannot run is reported as such."""
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(MODEL))
    buf = io.BytesIO(); Image.new("RGB", (1280, 720), (128, 128, 128)).save(buf, "JPEG", quality=92); blank = buf.getvalue()
    monkeypatch.setattr(panelpilot, "_infer", lambda *a, **k: [])      # the model ran and found nothing (a flat grey frame is out of distribution: the real model reports glass on it)
    monkeypatch.setattr("app.checks.frame_metrics", lambda data: {"luma": .5, "sharpness": 100})   # a flat grey frame would be refused as blurry; this test is about the model
    cid = "lab-" + uuid.uuid4().hex[:10]
    db.put("cases", cid, Case(case_id=cid, invite_code=cid, plate_declared_masked="MH ** 1234", vehicle_label="Test car").model_dump(mode="json"))
    h = {"Authorization": "Bearer " + auth.make_case_token(cid)}
    aid = client.post(f"/api/cases/{cid}/attempts", headers=h).json()["attempt_id"]
    attempt = db.get("attempts", aid); attempt["required_shots"] = ["LEFT_SIDE"]; db.put("attempts", aid, attempt)
    path = f"/api/attempts/{aid}/scans"; capture_id = str(uuid.uuid4())
    r = client.post(path, headers=h, data={"shot_code": "LEFT_SIDE", "request_id": str(uuid.uuid4()), "defer_analysis": "true", "photo_metadata": json.dumps([metadata(capture_id, "LEFT_SIDE", (1280, 720))]),
                                          "capture_hints": json.dumps({"captureProtocol": "manual-single-v1"})}, files=[("video", ("scan.mp4", short_clip)), ("photos", (capture_id + ".jpg", blank, "image/jpeg"))])
    assert r.status_code == 202, r.text
    client.post(path + "/analyze", headers=h)
    job = client.get(path, headers=h).json()[0]
    assert job["status"] == "complete", job["issues"]
    assert job["findings"] == [] and job["damage_clearance"] is False and job["assessment_status"] == "HUMAN_REVIEW_REQUIRED"
    # now the model cannot run: the photo is recorded as failed, never as "analysed, nothing found"
    monkeypatch.setattr(panelpilot, "_infer", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    cid2 = "lab-" + uuid.uuid4().hex[:10]
    db.put("cases", cid2, Case(case_id=cid2, invite_code=cid2, plate_declared_masked="MH ** 1234", vehicle_label="Test car").model_dump(mode="json"))
    h2 = {"Authorization": "Bearer " + auth.make_case_token(cid2)}
    aid2 = client.post(f"/api/cases/{cid2}/attempts", headers=h2).json()["attempt_id"]
    attempt = db.get("attempts", aid2); attempt["required_shots"] = ["LEFT_SIDE"]; db.put("attempts", aid2, attempt)
    path2 = f"/api/attempts/{aid2}/scans"; capture2 = str(uuid.uuid4())
    client.post(path2, headers=h2, data={"shot_code": "LEFT_SIDE", "request_id": str(uuid.uuid4()), "defer_analysis": "true", "photo_metadata": json.dumps([metadata(capture2, "LEFT_SIDE", (1280, 720))]),
                                         "capture_hints": json.dumps({"captureProtocol": "manual-single-v1"})}, files=[("video", ("scan.mp4", short_clip)), ("photos", (capture2 + ".jpg", blank, "image/jpeg"))])
    client.post(path2 + "/analyze", headers=h2)
    failed = client.get(path2, headers=h2).json()[0]
    assert failed["ai_status"] in ("error", "partial") and failed["frames_analyzed"] == 0 and failed["damage_clearance"] is False
    assert [o["status"] for o in failed["image_outcomes"] if o.get("capture_id")] == ["failed"]
    assert failed["retry_available"] is True
