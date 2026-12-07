"""Head-to-head evaluation: the installed PanelPilot ONNX checkpoint vs ReverendBayes YOLO11m `trained.pt`.

Both models share the same six classes and the same 640 px letterbox preprocessing, so they are compared through the
SAME production code path (`app.vision.panelpilot._pil_tensor` / `_raw` / `_emit`) and the same ground truth and
matching rules as `evaluation/detector_eval.py`. One model per process, detections cached, metrics applied offline.

  export  python evaluation/model_compare.py export
  run     python evaluation/model_compare.py run --model panelpilot --split dev
  run     python evaluation/model_compare.py run --model new --split dev
  report  python evaluation/model_compare.py report --split dev

Decision rule, written before the run: replace PanelPilot only if the new checkpoint raises mAP50 AND mAP50-95 by at
least +0.02 absolute on dev and keeps precision/recall at the production operating point (and on test), with p95
latency under 1 s. Anything inside noise keeps the checkpoint that is already installed and verified.
"""
from __future__ import annotations

import argparse, json, os, sys, time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "evaluation"))
sys.path.insert(0, str(ROOT / "services/inspection"))
os.environ.setdefault("PS03_ENV", "dev")

import detector_eval as de  # noqa: E402  (shares dataset loading, splits and matching rules)

OUT = ROOT / "evaluation/results/detector_compare"
COMPARE = ROOT / "benchmark/external/compare"
NEW_PT = COMPARE / "trained.pt"
NEW_ONNX = COMPARE / "trained.onnx"
FLOOR = 0.05           # cache everything down to this score; operating thresholds are applied offline
MAX_DETECTIONS = 20    # same cap as production
THRESHOLDS = (0.25, 0.15, 0.10, 0.05)
EVAL_CLASSES = de.EVAL_CLASSES


def _frame(data: bytes):
    from app.vision.base import FrameInput
    from app.schemas import ShotCode
    return FrameInput("eval", ShotCode.LEFT_SIDE, data, "image/jpeg", "a", "m", 0, False, True)


def _rows(dets, w: int, h: int) -> list[list]:
    """Production detections (normalised 0..1) -> detector_eval cache rows (pixel boxes)."""
    return [[d.damage_type, round(d.confidence, 4),
             round(d.evidence.bbox.x * w, 1), round(d.evidence.bbox.y * h, 1),
             round((d.evidence.bbox.x + d.evidence.bbox.w) * w, 1),
             round((d.evidence.bbox.y + d.evidence.bbox.h) * h, 1)] for d in dets]


def _infer_onnx(panelpilot, session, data: bytes):
    """One image through the production preprocessing + decode; only the runtime session differs."""
    image = panelpilot._open_rgb(data)
    tensor, content = panelpilot._pil_tensor(image)
    output = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: tensor})[0]
    return panelpilot._emit(*panelpilot._raw(output, content, FLOOR), _frame(data))


def export_new() -> None:
    """Export the PyTorch checkpoint to ONNX at 640 px so both models run through identical postprocessing."""
    from ultralytics import YOLO
    if not NEW_PT.is_file():
        raise SystemExit(f"missing {NEW_PT}; run benchmark/external/compare/fetch_assets.py first")
    model = YOLO(str(NEW_PT))
    names = [model.names[i] for i in sorted(model.names)]
    print("new model classes:", names)
    from app.vision import panelpilot
    if tuple(names) != tuple(panelpilot.CLASSES):
        raise SystemExit(f"class order mismatch: {names} != {list(panelpilot.CLASSES)}")
    path = Path(model.export(format="onnx", imgsz=panelpilot.INPUT_SIZE, opset=12, dynamic=False,
                             half=False, simplify=False))
    print("exported:", path)
    import onnxruntime as ort
    s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    print("onnx input:", s.get_inputs()[0].shape, s.get_inputs()[0].name,
          "| output:", s.get_outputs()[0].shape, s.get_outputs()[0].name)


def run(model: str, split: str, limit: int) -> None:
    from app.vision import panelpilot

    items = [i for i in de.load_items() if split == "all" or i["split"] == split]
    if limit:
        items = items[:limit]
    if model == "panelpilot":
        import onnxruntime as ort   # the earlier checkpoint, kept as *.old.onnx after the swap (production now pins the new one)
        path = (ROOT / "services/inspection/var/models/panelpilot-yolo11m.old.onnx").resolve()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        session = ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
        print(f"earlier-model session: {path}")
        infer = lambda data: _infer_onnx(panelpilot, session, data)
    else:
        import onnxruntime as ort
        if not NEW_ONNX.is_file():
            raise SystemExit(f"missing {NEW_ONNX}; run `python evaluation/model_compare.py export` first")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        session = ort.InferenceSession(str(NEW_ONNX), sess_options=options, providers=["CPUExecutionProvider"])
        print(f"new session: {NEW_ONNX}")
        infer = lambda data: _infer_onnx(panelpilot, session, data)

    cache, times, failures = {}, [], 0
    for n, item in enumerate(items):
        data = item["path"].read_bytes()
        with Image.open(item["path"]) as im:
            w, h = im.size
        t0 = time.perf_counter()
        try:
            dets = infer(data)
            times.append(time.perf_counter() - t0)
        except Exception as exc:
            failures += 1
            cache[item["name"]] = {"error": type(exc).__name__}
            continue
        cache[item["name"]] = {"w": w, "h": h, "dets": _rows(dets, w, h)}
        if (n + 1) % 100 == 0:
            print(f"  {model}: {n + 1}/{len(items)}", flush=True)

    OUT.mkdir(parents=True, exist_ok=True)
    meta = {"model": model, "split": split, "images": len(items), "failures": failures,
            "latency_s": {"median": round(float(np.median(times)), 3),
                          "p95": round(float(np.percentile(times, 95)), 3),
                          "mean": round(float(np.mean(times)), 3)},
            "floor": FLOOR, "max_detections": MAX_DETECTIONS,
            "classes": list(EVAL_CLASSES), "config": panelpilot.config()}
    if model == "panelpilot":
        meta["model_id"] = "shanexf/car-damage-yolo11m-ft (earlier PanelPilot ONNX)"
        meta["model_sha256"] = "36decd7c9e01a5d8e91ceff896076bbc3fc224b0ba6796699b231f0f4a0cecef"
    (OUT / f"cache_{model}_{split}.json").write_text(json.dumps({"meta": meta, "detections": cache}))
    print(json.dumps(meta))


def report(split: str) -> None:
    items = [i for i in de.load_items() if split == "all" or i["split"] == split]
    caches, metas = {}, {}
    for model in ("panelpilot", "new"):
        p = OUT / f"cache_{model}_{split}.json"
        if not p.is_file():
            raise SystemExit(f"missing {p}; run the model first")
        blob = json.loads(p.read_text())
        caches[model], metas[model] = blob["detections"], blob["meta"]

    result = {"split": split, "images": len(items), "models": {}, "paired_vs_panelpilot": {}}
    for model in ("panelpilot", "new"):
        result["models"][model] = {"cost": metas[model]["latency_s"], "failures": metas[model]["failures"],
                                   "metrics": de.evaluate(items, caches[model], list(THRESHOLDS), "strict")}
    for t in THRESHOLDS:  # paired image-level bootstrap of P/R/F1, new minus panelpilot
        result["paired_vs_panelpilot"][f"score>={t}"] = de.bootstrap(
            de.per_image_counts(items, caches["panelpilot"], t),
            de.per_image_counts(items, caches["new"], t))
    out = OUT / f"compare_{split}.json"
    out.write_text(json.dumps(result, indent=1))

    print(f"\nsplit={split}  images={len(items)}  strict classes={EVAL_CLASSES}  IoU 0.5  (paired bootstrap new - panelpilot)")
    print(f"{'model':<12}{'P':>7}{'R':>7}{'F1':>7}{'img-hit':>9}{'FP/img':>8}{'mAP50':>7}{'mAP50-95':>9} "
          f"{'dent R':>7}{'scr R':>7}{'crk R':>7}{'p50 s':>7}{'p95 s':>7}")
    for model in ("panelpilot", "new"):
        m = result["models"][model]["metrics"]
        cost = result["models"][model]["cost"]
        row = m["at"]["score>=0.25@IoU0.5"]
        print(f"{model:<12}{row['overall']['precision']:>7.3f}{row['overall']['recall']:>7.3f}{row['overall']['f1']:>7.3f}"
              f"{row['image_hit_rate']:>9.3f}{row['false_alarms_per_image']:>8.2f}{m['mAP50']:>7.3f}{m['mAP50-95']:>9.3f} "
              f"{row['classes']['dent']['recall']:>7.3f}{row['classes']['scratch']['recall']:>7.3f}"
              f"{row['classes']['crack']['recall']:>7.3f}{cost['median']:>7.3f}{cost['p95']:>7.3f}")
    for t in THRESHOLDS:
        p = result["models"]["panelpilot"]["metrics"]["at"][f"score>={t}@IoU0.5"]
        n = result["models"]["new"]["metrics"]["at"][f"score>={t}@IoU0.5"]
        print(f"thr {t:<5} P/R/F1  panelpilot {p['overall']['precision']:.3f}/{p['overall']['recall']:.3f}/{p['overall']['f1']:.3f}"
              f"   new {n['overall']['precision']:.3f}/{n['overall']['recall']:.3f}/{n['overall']['f1']:.3f}")
    print("\npaired bootstrap (95% CI), new minus panelpilot:")
    for t in THRESHOLDS:
        b = result["paired_vs_panelpilot"][f"score>={t}"]
        print(f"  thr {t:<5} " + "  ".join(f"{k} {b[k]['delta']:+.3f} [{b[k]['ci95'][0]:+.3f},{b[k]['ci95'][1]:+.3f}]"
                                           for k in ("precision", "recall", "f1")))
    print("wrote", out)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("export")
    r = sub.add_parser("run")
    r.add_argument("--model", required=True, choices=("panelpilot", "new"))
    r.add_argument("--split", default="dev", choices=("dev", "test", "all"))
    r.add_argument("--limit", type=int, default=0)
    p = sub.add_parser("report")
    p.add_argument("--split", default="dev", choices=("dev", "test", "all"))
    a = ap.parse_args()
    if a.cmd == "export":
        export_new()
    elif a.cmd == "run":
        run(a.model, a.split, a.limit)
    else:
        report(a.split)
