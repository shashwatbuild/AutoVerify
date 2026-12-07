"""Does a multi-stage clean-up before the damage model help it find more damage, especially on dull, dark, soft or noisy photos?

Experiment only: nothing here changes what the app does. Each stage acts only when the photo needs it. No super-resolution or generative
repair (they can invent texture that looks like damage). Same labelled photos and matching rule as damage_eval.py (IoU >= 0.25, class-agnostic).
Modes: original = photo as is; cleaned = only the cleaned copy goes to the model; both = model sees both and the boxes are merged.
Bad conditions are made by degrading the photos in code, which only approximates real phone captures.
Usage: PS03_ENV=dev services/inspection/.venv/bin/python evaluation/preprocess_eval.py [--max N]
"""
from __future__ import annotations

import argparse, io, json, sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
sys.path.insert(0, str(ROOT / "evaluation"))
from app.vision import panelpilot  # noqa: E402
from app.vision.base import FrameInput  # noqa: E402
from app.vision.enhance import clahe, gamma  # noqa: E402
from app.schemas import ShotCode  # noqa: E402
from damage_eval import DATA, iou, load_gt  # noqa: E402

FRAME = FrameInput("p", ShotCode.LEFT_SIDE, b"", "image/jpeg", "a", "m", 0, False, True)


def _gray(a):
    return cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)


def denoise(a):
    g = _gray(a).astype(np.float32)
    noise = float(np.median(np.abs(g - cv2.medianBlur(_gray(a), 3))))
    return cv2.fastNlMeansDenoisingColored(a, None, 5, 5, 7, 21) if noise >= 4 else a


def white_balance(a):
    means = a.reshape(-1, 3).mean(0)
    gain = np.clip(means.mean() / np.maximum(means, 1), 0.85, 1.18)
    return np.clip(a * gain, 0, 255).astype(np.uint8) if np.abs(gain - 1).max() > 0.08 else a


def exposure(a):
    out = gamma(a)
    return a if out is None else out


def contrast(a):
    lo, hi = np.percentile(_gray(a), (2, 98))
    return clahe(a) if hi - lo < 150 else a


def sharpen(a):
    if cv2.Laplacian(_gray(a), cv2.CV_64F).var() >= 120:
        return a
    return cv2.addWeighted(a, 1.5, cv2.GaussianBlur(a, (0, 0), 2), -0.5, 0)


STAGES = (denoise, white_balance, exposure, contrast, sharpen)


def clean(a):
    for stage in STAGES:
        a = stage(a)
    return a


def degrade(a, kind):
    f = a.astype(np.float32)
    if kind == "dull":
        f = (f - f.mean()) * 0.45 + f.mean()
    elif kind == "dark":
        f = f * 0.35
    elif kind == "blurry":
        f = cv2.GaussianBlur(f, (0, 0), max(a.shape) / 700)
    elif kind == "noisy":
        f = f + np.random.default_rng(7).normal(0, 14, f.shape)
    return np.clip(f, 0, 255).astype(np.uint8)


def raw(session, a):
    tensor, content = panelpilot._pil_tensor(Image.fromarray(a))
    return panelpilot._raw(session.run(["output0"], {"images": tensor})[0], content, 0.25)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--max", type=int, default=0); args = ap.parse_args()
    session = panelpilot._session(panelpilot.model_path().resolve())
    items = []
    for ann in sorted(DATA.glob("File*/ann/*.json")):
        gt, _, _ = load_gt(ann)
        img = ann.parent.parent / "img" / ann.name[:-5]
        if gt and img.exists():
            items.append((img, gt))
    items = items[: args.max] if args.max else items
    total = sum(len(g) for _, g in items)
    print(f"{len(items)} photos, {total} damage instances", flush=True)
    report = {}
    for kind in ("as_is", "dull", "dark", "blurry", "noisy"):
        count = {(m, c): [0, 0, 0] for m in ("original", "cleaned", "both") for c in (0.25, 0.70)}   # found, boxes, correct boxes
        for path, gt in items:
            with Image.open(path) as im:
                a = np.asarray(im.convert("RGB"))
            h, w = a.shape[:2]
            bad = degrade(a, kind)
            first, second = raw(session, bad), raw(session, clean(bad))
            merged = tuple(np.concatenate((x, y)) for x, y in zip(first, second))
            for mode, found in (("original", first), ("cleaned", second), ("both", merged)):
                dets = panelpilot._emit(*found, FRAME)
                for conf in (0.25, 0.70):
                    boxes = [np.array([b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h]) for b in (d.evidence.bbox for d in dets if d.confidence >= conf)]
                    n = count[(mode, conf)]
                    n[0] += sum(any(iou(g, b) >= 0.25 for b in boxes) for _, g in gt)
                    n[1] += len(boxes)
                    n[2] += sum(any(iou(b, g) >= 0.25 for _, g in gt) for b in boxes)
        for (mode, conf), (found, boxes, correct) in count.items():
            row = {"damage_found_pct": round(100 * found / total, 1), "box_precision_pct": round(100 * correct / max(1, boxes), 1), "boxes": boxes}
            report[f"{kind} | {mode} | conf {conf:.2f}"] = row
            print(f"{kind:7s} {mode:9s} conf {conf:.2f}  {row}", flush=True)
    out = ROOT / "evaluation/results/preprocess_eval.json"
    out.write_text(json.dumps({"photos": len(items), "instances": total, "iou_match": 0.25, "results": report}, indent=2))
    print("wrote", out)


if __name__ == "__main__":
    main()
