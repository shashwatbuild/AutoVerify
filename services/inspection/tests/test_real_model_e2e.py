"""Upload API -> job -> the REAL PanelPilot ONNX model -> recorded outcomes. Skipped when the checkpoint is not installed.

The input is a stock photo of a car turned into a short clip, not a phone capture, so this proves the plumbing and the
recording of outcomes; it says nothing about accuracy on real inspections.
"""
import json
import subprocess
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import auth
from app.main import app, db
from app.media import FFMPEG
from app.schemas import Case
from app.vision import panelpilot

ROOT = Path(__file__).resolve().parents[3]
PHOTO = ROOT / "apps/web/public/images/home-hero-xc90-side.jpg"
MODEL = ROOT / "services/inspection/var/models/panelpilot-yolo11m.onnx"
def installed_model_is_the_pinned_one(path) -> bool:
    """These tests prove behaviour of the PINNED checkpoint. A different file on this machine (for example the previous model, or an ONNX exported by another toolchain)
    would be refused by the app itself, so the tests skip with a reason instead of failing on something that is not a code fault."""
    import hashlib
    from app.vision import panelpilot
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == panelpilot.expected_sha256()


pytestmark = pytest.mark.skipif(not installed_model_is_the_pinned_one(MODEL) or not PHOTO.is_file(), reason="the pinned PanelPilot checkpoint or the sample photo is not installed on this machine")
client = TestClient(app)


def test_real_model_runs_on_every_sampled_image_and_records_an_outcome_for_each(tmp_path, monkeypatch):
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(MODEL))
    clip = tmp_path / "car.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-loop", "1", "-i", str(PHOTO), "-t", "5", "-r", "5", "-vf", "scale=1280:-2,format=yuv420p", "-pix_fmt", "yuv420p", str(clip)], check=True)
    monkeypatch.setattr("app.checks.frame_metrics", lambda data: {"luma": .5, "sharpness": 100})
    monkeypatch.setattr("app.fraud.moire_score", lambda data: 0.0)       # a still photo turned into a clip is not a screen recording
    monkeypatch.setattr("app.fraud.screen_edge", lambda data: False)
    cid = "e2e-" + uuid.uuid4().hex[:10]
    db.put("cases", cid, Case(case_id=cid, invite_code=cid, plate_declared_masked="MH ** 1234", vehicle_label="Test car").model_dump(mode="json"))
    h = {"Authorization": "Bearer " + auth.make_case_token(cid)}
    aid = client.post(f"/api/cases/{cid}/attempts", headers=h).json()["attempt_id"]
    r = client.post(f"/api/attempts/{aid}/scans", headers=h, data={"shot_code": "LEFT_SIDE", "request_id": str(uuid.uuid4()), "capture_hints": json.dumps({})}, files={"video": ("scan.mp4", clip.read_bytes())})
    assert r.status_code == 202
    job = client.get(f"/api/attempts/{aid}/scans", headers=h).json()[0]
    assert job["status"] == "complete" and job["ai_status"] in ("complete", "partial"), job["issues"]
    assert job["model_info"]["sha256"] == panelpilot.SHA256 and job["model_info"]["input_size"] == 640
    outcomes = job["image_outcomes"]
    assert len(outcomes) == len(job["frames"]) == 6                      # every sampled image has a recorded outcome
    assert all(o["status"] in ("analysed", "failed", "excluded", "not_applicable") for o in outcomes)
    assert sum(o["status"] == "analysed" for o in outcomes) == job["frames_analyzed"] >= 1
    assert all("latency_ms" in o for o in outcomes if o["status"] == "analysed")
    for f in job["findings"]:                                             # any finding points at real analysed frames
        assert f["evidence"] and {e["frame"] for e in f["evidence"]} <= {o["frame_id"] and int(o["frame_id"].rsplit("_", 1)[-1]) for o in outcomes if o["status"] == "analysed"}
        assert f["finding_id"] and f["verified_correspondence"] in (None, False)
