import numpy as np
import pytest

from app.schemas import ShotCode
from app.vision import panelpilot
from app.vision.base import FrameInput
from conftest import scene_png


def _frame(frame_id="side", shot=ShotCode.LEFT_SIDE, verified=True):
    return FrameInput(frame_id, shot, scene_png(), "image/png", "attempt", "recording", 13_000, verified)


def test_panelpilot_boxes_remove_letterbox_and_suppress_only_same_class_duplicates():
    frame = _frame()
    output = np.zeros((1, 10, 8400), dtype=np.float32)
    for i, (y, cls, score) in enumerate([(320, 0, 0.9), (321, 0, 0.8), (320, 1, 0.7), (30, 0, 0.6)]):
        output[0, :4, i] = (320, y, 128, 96 if i != 3 else 20)
        output[0, 4 + cls, i] = score

    detections = panelpilot._detections(output, (0, 80, 640, 480), frame)
    assert [d.damage_type for d in detections] == ["dent", "scratch"]
    ev = detections[0].evidence
    assert ev.frame_id == frame.frame_id and ev.media_id == "recording"
    assert ev.timestamp_ms == 13_000 and ev.timestamp_verified
    assert ev.bbox.model_dump() == pytest.approx({"x": 0.4, "y": 0.4, "w": 0.2, "h": 0.2})


def test_panelpilot_skips_unverified_timestamps_and_does_not_mark_no_candidates_clean(tmp_path, monkeypatch):
    model = tmp_path / "test.onnx"
    model.touch()
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(model))

    class Session:
        def run(self, _outputs, inputs):
            assert inputs["images"].shape == (1, 3, 640, 640)
            return [np.zeros((1, 10, 8400), dtype=np.float32)]

    monkeypatch.setattr(panelpilot, "_session", lambda _path: Session())
    result = panelpilot.analyze(
        [_frame(), _frame("unverified", ShotCode.RIGHT_SIDE, verified=False)],
        {"LEFT_SIDE": {"reasons": []}, "RIGHT_SIDE": {"reasons": []}},
    )
    assert result.status == "complete" and result.frames_analyzed == 1
    assert result.detections == []

    missing = panelpilot.analyze([_frame(verified=False)], {"LEFT_SIDE": {"reasons": []}})
    assert missing.status == "no_usable_frames" and missing.frames_analyzed == 0


def test_a_detector_crash_never_changes_the_automatic_outcome(clip, monkeypatch):
    from test_api import client, detail, fresh_case, submit

    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"REAR"})
    baseline = detail(a["attempt_id"])["decision"]
    monkeypatch.setattr(panelpilot, "analyze", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("onnx exploded")))
    cid2, hdr2 = fresh_case("demo-dent-0002")
    b, _ = submit(clip, cid2, hdr2, skip={"REAR"})
    d = detail(b["attempt_id"])
    assert d["panelpilot"]["status"] == "error" and d["panelpilot"]["detections"] == []
    assert d["decision"]["workflow"] != "TECHNICAL_REVIEW"                       # not demoted to technical review
    assert d["decision"]["recommendation"] == baseline["recommendation"] == "RESHOOT"
    assert d["decision"]["damage_register"] == []                                 # empty candidates never become a register entry


def test_the_decision_is_identical_whether_or_not_panelpilot_finds_anything(clip, monkeypatch):
    from app.schemas import BBox, EvidenceRef, PanelPilotAnalysis, PanelPilotDetection
    from test_api import detail, fresh_case, submit

    def detection(frame):
        return PanelPilotDetection(damage_type="dent", confidence=0.99, evidence=EvidenceRef(
            attempt_id=frame.attempt_id, media_id=frame.media_id, shot_code=frame.shot_code, timestamp_ms=frame.timestamp_ms,
            frame_id=frame.frame_id, timestamp_verified=True, bbox=BBox(x=0.1, y=0.1, w=0.5, h=0.5)))

    def run(find):
        monkeypatch.setattr(panelpilot, "analyze", lambda frames, checks: PanelPilotAnalysis(
            model_id="test", status="complete", frames_analyzed=len(frames), detections=[detection(f) for f in frames] if find else []))
        cid, hdr = fresh_case("demo-clean-0001")
        a, _ = submit(clip, cid, hdr)
        d = detail(a["attempt_id"])
        return d, {k: d["decision"][k] for k in ("recommendation", "workflow", "reasons", "reshoot_items", "damage_register", "annotations")}

    with_hits, decision_hits = run(find=True)
    without, decision_none = run(find=False)
    assert len(with_hits["panelpilot"]["detections"]) > 0 and without["panelpilot"]["detections"] == []
    assert decision_hits == decision_none                                          # same rules outcome either way
    assert decision_none["damage_register"] == []                                  # high-score candidates never enter the register
    assert decision_none["recommendation"] is None and decision_none["workflow"] == "HUMAN_REVIEW"   # and no candidates is not an approval


def test_stored_still_is_inferred_without_claiming_verified_video_time(tmp_path, monkeypatch):
    model=tmp_path/"test.onnx"; model.touch(); monkeypatch.setenv("PS03_PANELPILOT_MODEL",str(model))
    class Session:
        def run(self,*args):
            output=np.zeros((1,10,8400),dtype=np.float32)
            output[0,:4,0]=(320,320,128,96); output[0,4,0]=.9
            return [output]
    monkeypatch.setattr(panelpilot,"_session",lambda path:Session())
    frame=_frame(verified=False); frame.still_image=True
    result=panelpilot.analyze([frame],{"LEFT_SIDE":{"reasons":[]}})
    assert result.frames_analyzed==1 and result.detections
    assert result.detections[0].evidence.timestamp_verified is False
