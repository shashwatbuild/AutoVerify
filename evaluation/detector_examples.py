"""Real model outputs on real labelled photos: one true positive, one false positive and one miss, from the cached TEST-split detections.
  services/inspection/.venv/bin/python evaluation/detector_examples.py [--variant baseline_f001] [--thr 0.25]
Green = ground-truth box (class), grey = ignored label (no model class), red = model detection (class score). Left: original. Right: annotated.
Images come from yusufnull/car-parts-and-damage-dataset (MIT, see the report for provenance); only small derived copies are written.
"""
import argparse, json, sys
from pathlib import Path
from PIL import Image, ImageDraw
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "evaluation"))
import detector_eval as E

ap = argparse.ArgumentParser(); ap.add_argument("--variant", default="baseline_f001"); ap.add_argument("--thr", type=float, default=0.25); a = ap.parse_args()
items = {i["name"]: i for i in E.load_items() if i["split"] == "test"}
cache = json.loads((E.OUT / f"cache_{a.variant}_test.json").read_text())["detections"]
best = {"tp": (-1, None, None), "fp": (-1, None, None), "miss": (-1, None, None)}
for name, item in items.items():
    dets = [(d[0], d[1], d[2:]) for d in cache[name]["dets"] if d[0] in E.EVAL_CLASSES and d[1] >= a.thr]
    out, missed = E.match_image(dets, item["gt"], item["ignore"], 0.5)
    for (cls, score, kind), (_, _, box) in zip(out, sorted(dets, key=lambda d: -d[1])):
        if kind == "tp" and score > best["tp"][0]: best["tp"] = (score, name, box)
        if kind == "fp" and score > best["fp"][0]: best["fp"] = (score, name, box)
    if not dets and len(item["gt"]) > best["miss"][0]: best["miss"] = (len(item["gt"]), name, None)
out_dir = E.OUT / "examples"; out_dir.mkdir(exist_ok=True)
for kind, (_, name, _) in best.items():
    if not name: print("no", kind, "example"); continue
    item = items[name]; im = Image.open(item["path"]).convert("RGB"); left = im.copy(); right = im.copy(); d = ImageDraw.Draw(right)
    for b in item["ignore"]: d.rectangle(list(b), outline=(150, 150, 150), width=2)
    for c, b in item["gt"]: d.rectangle(list(b), outline=(0, 200, 0), width=3); d.text((b[0] + 3, b[1] + 2), c, fill=(0, 200, 0))
    for c, s, b in [(x[0], x[1], x[2:]) for x in cache[name]["dets"] if x[0] in E.EVAL_CLASSES and x[1] >= a.thr]:
        d.rectangle(list(b), outline=(230, 30, 30), width=3); d.text((b[0] + 3, b[1] + 14), f"{c} {s:.2f}", fill=(230, 30, 30))
    scale = 640 / im.width; w, h = 640, round(im.height * scale)
    canvas = Image.new("RGB", (w * 2 + 6, h), (255, 255, 255)); canvas.paste(left.resize((w, h)), (0, 0)); canvas.paste(right.resize((w, h)), (w + 6, 0))
    canvas.save(out_dir / f"{kind}.jpg", quality=85); print(kind, name, "->", out_dir / f"{kind}.jpg")
