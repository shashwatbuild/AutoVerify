"""Detector input variants: coordinates must map back to the ORIGINAL photo, experiments must be off by default, and EXIF rotation must be applied."""
import io

import numpy as np
from PIL import Image

from app.schemas import ShotCode
from app.vision import enhance, panelpilot
from app.vision.base import FrameInput

FRAME = FrameInput("f", ShotCode.LEFT_SIDE, b"", "image/jpeg", "a", "m", 0, False, True)


class FakeSession:
    """Returns one scratch box at centre-x 200 (not symmetric, so a mirror is visible), centre-y 320, 64x64 px in 640-space, for every pass."""

    def __init__(self):
        self.calls = 0

    def run(self, _names, _inputs):
        self.calls += 1
        out = np.zeros((1, 10, 8400), dtype=np.float32)
        out[0, :4, 0] = (200, 320, 64, 64)
        out[0, 4 + 1, 0] = 0.9   # class 1 = scratch
        return [out]


def jpeg(size=(1000, 1000), orientation=None, color=(120, 120, 120)):
    image = Image.new("RGB", size, color)
    buffer = io.BytesIO()
    exif = Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    image.save(buffer, "JPEG", exif=exif)
    return buffer.getvalue()


def boxes(found):
    return sorted((round(d.evidence.bbox.x, 3), round(d.evidence.bbox.y, 3), round(d.evidence.bbox.x + d.evidence.bbox.w, 3), round(d.evidence.bbox.y + d.evidence.bbox.h, 3)) for d in found)


def has(found, expected, tol=0.003):
    return any(all(abs(a - b) <= tol for a, b in zip(box, expected)) for box in found)


def clear(monkeypatch):
    for name in ("PS03_PANELPILOT_MODE", "PS03_PANELPILOT_CONF", "PS03_PANELPILOT_FLIP", "PS03_PANELPILOT_ENHANCE"):
        monkeypatch.delenv(name, raising=False)


def test_experiments_are_off_by_default(monkeypatch):
    clear(monkeypatch)
    cfg = panelpilot.config()
    assert cfg["mode"] == "full" and cfg["flip"] is False and cfg["enhance"] is None and cfg["confidence"] == panelpilot.CONFIDENCE
    session = FakeSession()
    found = panelpilot._infer(session, jpeg(), FRAME)
    assert session.calls == 1 and len(found) == 1


def test_full_frame_box_is_in_original_coordinates(monkeypatch):
    clear(monkeypatch)
    found = boxes(panelpilot._infer(FakeSession(), jpeg(), FRAME))
    assert len(found) == 1 and has(found, (0.2625, 0.45, 0.3625, 0.55))   # (168..232)/640, (288..352)/640


def test_tiles_map_back_to_the_original_photo(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv("PS03_PANELPILOT_MODE", "tiled")
    session = FakeSession()
    found = boxes(panelpilot._infer(session, jpeg(), FRAME))
    assert session.calls == 5   # full photo + four overlapping tiles
    # tile origin (400, 400), 600 px wide on a 1000 px photo: x = (400 + 0.2625*600)/1000, y = (400 + 0.45*600)/1000
    assert has(found, (0.5575, 0.67, 0.6175, 0.73))
    assert has(found, (0.2625, 0.45, 0.3625, 0.55))   # the full-photo pass
    # tile origin (0, 0): x = 0.2625*0.6
    assert has(found, (0.1575, 0.27, 0.2175, 0.33))
    assert all(0 <= v <= 1 for box in found for v in box)


def test_mirrored_pass_is_mapped_back_not_left_mirrored(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv("PS03_PANELPILOT_FLIP", "1")
    session = FakeSession()
    found = boxes(panelpilot._infer(session, jpeg(), FRAME))
    assert session.calls == 2
    assert len(found) == 2 and has(found, (0.2625, 0.45, 0.3625, 0.55)) and has(found, (0.6375, 0.45, 0.7375, 0.55))   # the mirror of x, in the original frame


def test_exif_rotation_is_applied_before_the_model(monkeypatch):
    clear(monkeypatch)
    image = panelpilot._open_rgb(jpeg(size=(400, 200), orientation=6))   # stored landscape, displayed portrait
    assert image.size == (200, 400)
    assert panelpilot._open_rgb(jpeg(size=(400, 200))).size == (400, 200)


def test_enhancement_is_an_extra_pass_and_never_touches_the_original(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv("PS03_PANELPILOT_ENHANCE", "gamma")
    dark = jpeg(color=(30, 30, 30))
    session = FakeSession()
    panelpilot._infer(session, dark, FRAME)
    assert session.calls == 2          # original + corrected copy
    well_exposed = FakeSession()
    panelpilot._infer(well_exposed, jpeg(color=(120, 120, 120)), FRAME)
    assert well_exposed.calls == 1     # nothing to correct, no extra cost
    assert panelpilot.config()["enhance"] == "gamma"


def test_gamma_and_clahe_are_mild_and_safe():
    dark = np.full((64, 64, 3), 30, dtype=np.uint8)
    fixed = enhance.gamma(dark)
    assert fixed is not None and fixed.mean() > dark.mean() and fixed.mean() < 200 and (dark == 30).all()
    assert enhance.gamma(np.full((64, 64, 3), 120, dtype=np.uint8)) is None
    assert enhance.clahe(dark).shape == dark.shape


def test_cross_tile_duplicates_merge_but_distinct_neighbours_and_other_classes_stay():
    boxes_ = np.array([[0.10, 0.10, 0.30, 0.20],    # best, a scratch
                       [0.12, 0.12, 0.18, 0.17],    # a small tile fragment of the SAME scratch: fully inside it, IoU only 0.15
                       [0.28, 0.10, 0.48, 0.20],    # a neighbouring scratch overlapping only 10% -> kept
                       [0.10, 0.10, 0.30, 0.20]])   # same place but a dent -> kept (different class)
    classes = np.array([1, 1, 1, 0]); scores = np.array([0.9, 0.7, 0.6, 0.5])
    merged = panelpilot._emit(classes, scores, boxes_, FRAME, contain=0.6)
    assert sorted(d.damage_type for d in merged) == ["dent", "scratch", "scratch"]
    assert len(panelpilot._emit(classes, scores, boxes_, FRAME, contain=0.0)) == 4   # plain NMS alone keeps the fragment


def test_merge_is_part_of_tiled_mode_only(monkeypatch):
    clear(monkeypatch)
    assert panelpilot.merge_ios() == 0.0
    monkeypatch.setenv("PS03_PANELPILOT_MODE", "tiled")
    assert panelpilot.merge_ios() == 0.6 and panelpilot.config()["merge_ios"] == 0.6
    monkeypatch.setenv("PS03_PANELPILOT_MERGE_IOS", "0")
    assert panelpilot.merge_ios() == 0.0


def test_expected_hash_comes_from_the_sidecar_next_to_the_model_else_the_pinned_constant(monkeypatch, tmp_path):
    model = tmp_path / "m.onnx"; model.write_bytes(b"x")
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(model)); monkeypatch.delenv("PS03_PANELPILOT_SHA256_FILE", raising=False)
    assert panelpilot.expected_sha256() == panelpilot.SHA256                       # no sidecar: the pinned constant
    (tmp_path / "m.onnx.sha256").write_text("ab" * 32 + "\n")
    assert panelpilot.expected_sha256() == "ab" * 32                               # a build records its own export's hash next to it
    (tmp_path / "m.onnx.sha256").write_text("not a hash")
    assert panelpilot.expected_sha256() == panelpilot.SHA256                       # garbage is ignored, never trusted


def test_glass_lamp_and_tyre_need_a_high_score_but_dent_scratch_crack_do_not():
    import numpy as np
    def out(cls, score):
        o = np.zeros((1, 10, 8400), dtype=np.float32); o[0, :4, 0] = (320, 320, 100, 100); o[0, 4 + cls, 0] = score; return o
    content = (0, 0, 640, 640)
    assert len(panelpilot._raw(out(4, 0.49), content, 0.10)[1]) == 0      # weak "broken lamp": dropped (a notebook was read as one at 0.49)
    assert len(panelpilot._raw(out(4, 0.80), content, 0.10)[1]) == 1      # a confident one is kept
    assert len(panelpilot._raw(out(1, 0.12), content, 0.10)[1]) == 1      # a faint scratch is still a candidate for review


def test_clean_helps_only_photos_that_need_it_and_never_replaces_the_original(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv("PS03_PANELPILOT_ENHANCE", "clean")
    ramp = np.tile(np.linspace(100, 130, 400, dtype=np.float32), (300, 1))
    dull = np.repeat(ramp[:, :, None], 3, axis=2).astype(np.uint8)       # smooth and flat: low contrast, not noisy
    fixed = enhance.clean(dull)
    assert fixed is not None and np.percentile(fixed, 98) - np.percentile(fixed, 2) > np.percentile(dull, 98) - np.percentile(dull, 2)
    assert dull.min() == 100 and dull.max() == 130                     # the input array is untouched
    good = np.zeros((300, 400, 3), dtype=np.uint8); good[:, :200] = 40; good[:, 200:] = 210; good[::7] = 120
    assert enhance.clean(good) is None                                      # nothing to fix: no extra pass
    big = np.full((3000, 4000, 3), 30, dtype=np.uint8)
    assert max(enhance.clean(big).shape[:2]) == enhance.MAX_SIDE            # cleaned at working size, not phone size
    assert panelpilot.config()["enhance"] == "clean"
    dark = jpeg(color=(30, 30, 30)); session = FakeSession()
    panelpilot._infer(session, dark, FRAME)
    assert session.calls == 2
