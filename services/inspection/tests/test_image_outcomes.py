import numpy as np

from app.schemas import ShotCode
from app.vision import panelpilot
from app.vision.base import FrameInput
from conftest import scene_png


def frame(frame_id, shot=ShotCode.LEFT_SIDE, still=True, capture_id=None, kind="video_frame"):
    return FrameInput(frame_id, shot, scene_png(), "image/png", "attempt", "recording", 0, False, still, capture_id=capture_id, capture_type=kind)


class Session:
    def __init__(self, fail_on=None):
        self.calls, self.fail_on = 0, fail_on

    def run(self, *_):
        self.calls += 1
        if self.fail_on == self.calls:
            raise RuntimeError("boom")
        out = np.zeros((1, 10, 8400), dtype=np.float32)
        out[0, :4, 0] = (320, 320, 128, 96); out[0, 4, 0] = 0.9
        return [out]


def install(monkeypatch, tmp_path, session):
    model = tmp_path / "m.onnx"; model.touch()
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(model))
    monkeypatch.setattr(panelpilot, "_session", lambda _p: session)


def test_every_image_gets_an_outcome_with_the_model_version_and_timing(monkeypatch, tmp_path):
    install(monkeypatch, tmp_path, Session())
    frames = [frame("a", capture_id="c1", kind="close_up"), frame("b", capture_id="c2", kind="full_view"),
              frame("c", still=False), frame("d", ShotCode.ODOMETER)]
    result = panelpilot.analyze(frames, {"LEFT_SIDE": {"reasons": []}, "ODOMETER": {"reasons": []}})
    by = {r["frame_id"]: r for r in result.frame_outcomes}
    assert set(by) == {"a", "b", "c", "d"}                       # nothing silently dropped
    assert by["a"]["status"] == "analysed" and by["a"]["capture_type"] == "close_up" and by["a"]["detections"] == 1 and by["a"]["latency_ms"] >= 0
    assert by["b"]["status"] == "analysed" and by["b"]["capture_type"] == "full_view"
    assert by["c"]["status"] == "excluded" and by["c"]["reason"] == "UNVERIFIED_TIMESTAMP"
    assert by["d"]["status"] == "not_applicable"
    assert result.model_sha256 == panelpilot.SHA256 and result.input_size == 640 and result.confidence_threshold == panelpilot.CONFIDENCE
    assert result.status == "complete" and result.latency_ms is not None


def test_a_failed_image_is_recorded_as_failed_and_the_job_is_partial(monkeypatch, tmp_path):
    install(monkeypatch, tmp_path, Session(fail_on=2))
    result = panelpilot.analyze([frame("a", capture_id="c1"), frame("b", capture_id="c2")], {"LEFT_SIDE": {"reasons": []}})
    statuses = {r["frame_id"]: r for r in result.frame_outcomes}
    assert statuses["a"]["status"] == "analysed"
    assert statuses["b"]["status"] == "failed" and statuses["b"]["reason"] == "INFERENCE_FAILED:RuntimeError"
    assert result.status == "partial"


def test_a_view_that_failed_its_quality_check_is_excluded_with_the_reason_not_dropped(monkeypatch, tmp_path):
    install(monkeypatch, tmp_path, Session())
    result = panelpilot.analyze([frame("a")], {"LEFT_SIDE": {"reasons": ["GLARE"]}})
    assert result.status == "no_usable_frames"
    assert result.frame_outcomes[0]["status"] == "excluded" and result.frame_outcomes[0]["reason"] == "VIEW_CHECK_FAILED:GLARE"


def test_when_the_model_cannot_load_every_applicable_image_is_failed_not_clean(monkeypatch, tmp_path):
    model = tmp_path / "m.onnx"; model.touch(); monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(model))
    def broken(_p): raise ValueError("checksum mismatch")
    monkeypatch.setattr(panelpilot, "_session", broken)
    result = panelpilot.analyze([frame("a")], {"LEFT_SIDE": {"reasons": []}})
    assert result.status == "error" and result.frame_outcomes[0]["status"] == "failed" and result.frame_outcomes[0]["reason"] == "MODEL_LOAD_FAILED"


def test_a_missing_model_means_unavailable_outcomes_never_a_clean_result(monkeypatch, tmp_path):
    monkeypatch.delenv("PS03_PANELPILOT_MODEL", raising=False)
    monkeypatch.setattr(panelpilot, "model_path", lambda: tmp_path / "absent.onnx")
    assert panelpilot.analyze([frame("a")], {"LEFT_SIDE": {"reasons": []}}) is None
    rows = panelpilot.not_run_outcomes([frame("a"), frame("b", ShotCode.CHASSIS_NUMBER)], "MODEL_UNAVAILABLE")
    assert rows[0]["status"] == "failed" and rows[0]["reason"] == "MODEL_UNAVAILABLE" and rows[1]["status"] == "not_applicable"
