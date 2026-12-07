"""Speed and memory of the configured damage detector, plus what it says on a handful of sample photos.

This is a probe, NOT a benchmark: the sample photos are stock images of undamaged cars, so a detection here is a false alarm on that photo,
but a handful of photos says nothing about the real false-alarm rate. Accuracy on damaged cars comes from evaluation/damage_eval.py.
Usage: services/inspection/.venv/bin/python evaluation/panelpilot_probe.py [image ...]
"""
from __future__ import annotations

import json, resource, sys, time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
from app.vision import panelpilot  # noqa: E402

DEFAULT = ["home-hero-xc90.jpg", "home-hero-xc90-side.jpg", "home-hero-volvo.jpg", "home-hero-ex90.jpg"]


def rss_mb() -> float:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(peak / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)


def main(paths: list[Path]) -> dict:
    model = ROOT / "services/inspection/var/models/panelpilot-yolo11m.onnx"
    base = rss_mb()
    t = time.perf_counter(); session = panelpilot._session(model.resolve()); load_s = round(time.perf_counter() - t, 2)
    after_load = rss_mb()
    rows = []
    for path in paths:
        data = path.read_bytes()
        tensor, content = panelpilot._image_tensor(data)
        times = []
        for _ in range(5):
            t = time.perf_counter(); out = session.run(["output0"], {"images": tensor})[0]; times.append((time.perf_counter() - t) * 1000)
        from app.vision.base import FrameInput
        from app.schemas import ShotCode
        dets = panelpilot._detections(out, content, FrameInput("p", ShotCode.LEFT_SIDE, data, "image/jpeg", "a", "m", 0, False, True))
        rows.append({"image": path.name, "inference_ms_median": round(float(np.median(times)), 1), "inference_ms_max": round(max(times), 1),
                     "detections": [{"class": d.damage_type, "score": round(d.confidence, 2)} for d in dets]})
    return {"model": panelpilot.MODEL_ID, "sha256": panelpilot.SHA256, "input_size": panelpilot.INPUT_SIZE, "confidence_threshold": panelpilot.CONFIDENCE,
            "providers": session.get_providers(), "load_seconds": load_s, "rss_mb_before_load": base, "rss_mb_after_load": after_load, "rss_mb_peak": rss_mb(),
            "per_image": rows, "note": "probe on undamaged stock photos; not accuracy evidence"}


if __name__ == "__main__":
    imgs = [Path(a) for a in sys.argv[1:]] or [ROOT / "apps/web/public/images" / n for n in DEFAULT]
    result = main([p for p in imgs if p.is_file()])
    out = ROOT / "evaluation/results/panelpilot_probe.json"
    out.write_text(json.dumps(result, indent=1)); print(json.dumps(result, indent=1))
