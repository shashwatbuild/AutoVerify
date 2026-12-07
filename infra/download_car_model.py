"""Fetch the official Ultralytics yolo11n.pt (COCO), verify its SHA-256, export to ONNX (640, opset 12) and write the export's own hash next to it.

Used only in the Docker build stage (needs ultralytics and torch). The .pt is checked before it is loaded. The exporter stamps a date into the file, so the
exported ONNX is not byte-reproducible: the app trusts the sidecar written here, and trust rests on the pinned .pt hash.
"""
import argparse
import hashlib
import shutil
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

URL = "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt"
PT_SHA256 = "0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1"
PT_SIZE = 5613764


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(output: Path):
    from ultralytics import YOLO
    pt = Path(tempfile.mkdtemp()) / "yolo11n.pt"
    for attempt in range(3):
        try:
            with urlopen(URL, timeout=120) as source, pt.open("wb") as target:
                shutil.copyfileobj(source, target)
            if pt.stat().st_size == PT_SIZE and sha(pt) == PT_SHA256:
                break
            raise ValueError("yolo11n.pt checksum mismatch")
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)
    exported = Path(YOLO(str(pt)).export(format="onnx", imgsz=640, opset=12, dynamic=False, simplify=False, half=False))
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(exported, output)
    Path(str(output) + ".sha256").write_text(sha(output) + "\n")
    print("Car-check model installed:", sha(output), "from yolo11n.pt", PT_SHA256)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    build(parser.parse_args().output)
