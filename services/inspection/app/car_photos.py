"""A studio-style picture of the customer's car model, found automatically for ANY make and model.

Photos are openly licensed pictures from Wikimedia Commons. The car is cut out of its background (a small open model, Silueta/U2-Net, runs locally) so the app can show it clean on a studio floor, like a car site, instead of a street. The first request for a model searches Commons, picks the best front
view (skipping interiors, engines, rally cars, rear views), and saves it in var/car_photos, so every later request is instant and
offline. Only the model name (for example "BMW 3 Series") is sent out: no name, plate or policy. A few popular Indian models ship
with the app. If nothing good is found the app shows a typical car of the same body style, so a customer never sees a blank.
"""
from __future__ import annotations

import io
import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional

from PIL import Image

from .config import repo_root
from .storage import data_dir

LOG = logging.getLogger(__name__)
UA = {"User-Agent": "car-inspection-demo/1.0 (self-inspection prototype; model-photo lookup)"}
BUNDLED = ["sonet", "i20", "creta", "swift", "nexon", "city", "seltos", "tiago", "scorpio"]
BAD_TITLE = re.compile(r"interior|engine|dashboard|cockpit|seat|wheel|rim\b|emblem|badge|logo|headlight|taillight|tail light|rear|back view|cutaway|wrc|rally|race|racing|concept|cabin|trunk|boot|grille|detail|key\b|steering|mirror|diagram|drawing|\.svg|crash|accident|wreck|police|taxi|army|military", re.I)
GOOD_LICENSE = re.compile(r"^(cc0|cc by|cc-by|public domain|pd)", re.I)
_LOCK = threading.Lock()
_BUSY: dict[str, threading.Lock] = {}


def cache_dir() -> Path:
    d = data_dir() / "car_photos"
    d.mkdir(parents=True, exist_ok=True)
    return d


def slugify(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")[:60]


def clean_label(vehicle_label: str) -> str:
    """'Hyundai Creta · grey' -> 'Hyundai Creta'."""
    return vehicle_label.split("·")[0].strip()


def bundled_slug(label: str) -> Optional[str]:
    low = label.lower()
    return next((b for b in BUNDLED if re.search(rf"\b{re.escape(b)}\b", low)), None)


def bundled_credit(slug: str) -> dict:
    for base in (repo_root() / "apps" / "web" / "public" / "cars", repo_root() / "apps" / "web" / "dist" / "cars"):
        f = base / "credits.json"
        if f.is_file():
            try:
                c = json.loads(f.read_text()).get(slug)
                if c:
                    return {"author": c["author"], "license": c["license"], "source": c["source"]}
            except Exception:
                pass
    return {}


SILUETA_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx"
_SESSION = None
_SESSION_LOCK = threading.Lock()


def _model_file() -> Optional[Path]:
    f = data_dir() / "models" / "silueta.onnx"
    if f.is_file() and f.stat().st_size > 10_000_000:
        return f
    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".part")
        tmp.write_bytes(_get(SILUETA_URL))
        tmp.replace(f)
        return f
    except Exception:
        LOG.warning("could not download the cut-out model", exc_info=True)
        return None


def cutout(jpeg: bytes) -> Optional[bytes]:
    """The car on a transparent background (WebP), trimmed to the car. None if the model is unavailable or finds no car."""
    global _SESSION
    import numpy as np
    import onnxruntime as ort
    with _SESSION_LOCK:
        if _SESSION is None:
            f = _model_file()
            if f is None:
                return None
            _SESSION = ort.InferenceSession(str(f), providers=["CPUExecutionProvider"])
    im = Image.open(io.BytesIO(jpeg)).convert("RGB")
    a = np.asarray(im.resize((320, 320), Image.LANCZOS), dtype=np.float32)
    a = a / max(float(a.max()), 1e-6)
    t = np.stack([(a[..., 0] - 0.485) / 0.229, (a[..., 1] - 0.456) / 0.224, (a[..., 2] - 0.406) / 0.225], 0)[None].astype(np.float32)
    out = _SESSION.run(None, {_SESSION.get_inputs()[0].name: t})[0][0, 0]
    out = (out - out.min()) / (out.max() - out.min() + 1e-8)
    mask = Image.fromarray((out * 255).astype("uint8")).resize(im.size, Image.LANCZOS)
    m = np.asarray(mask, dtype=np.float32) / 255
    m = np.clip((m - 0.15) / 0.7, 0, 1)
    if (m > 0.5).mean() < 0.08:   # barely anything found: not a usable cut-out
        return None
    rgba = im.convert("RGBA"); rgba.putalpha(Image.fromarray((m * 255).astype("uint8")))
    ys, xs = np.where(m > 0.35)
    pad = int(0.03 * im.size[0])
    box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(im.size[0], xs.max() + pad), min(im.size[1], ys.max() + pad))
    rgba = rgba.crop(box)
    rgba.thumbnail((1200, 1200))
    buf = io.BytesIO(); rgba.save(buf, "WEBP", quality=88, method=4)
    return buf.getvalue()


def _get(url: str, tries: int = 3) -> bytes:
    for i in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25).read()
        except urllib.error.HTTPError as e:
            if e.code == 429 and i < tries - 1:
                time.sleep(3 * (i + 1))
                continue
            raise
    raise RuntimeError("unreachable")


def _commons_search(query: str) -> list[dict]:
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "generator": "search", "gsrsearch": f"{query} filetype:bitmap", "gsrnamespace": 6, "gsrlimit": 20,
        "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": 1600, "format": "json"})
    pages = json.loads(_get(url)).get("query", {}).get("pages", {})
    out = []
    for p in pages.values():
        ii = (p.get("imageinfo") or [{}])[0]
        md = ii.get("extmetadata", {})
        out.append({"title": p.get("title", ""), "w": ii.get("width", 0), "h": ii.get("height", 0), "thumb": ii.get("thumburl"),
                    "license": md.get("LicenseShortName", {}).get("value", ""), "author": re.sub(r"<[^>]+>", "", md.get("Artist", {}).get("value", "")).strip(),
                    "source": ii.get("descriptionurl", "")})
    return out


def pick_best(label: str, results: list[dict], year: Optional[int] = None) -> Optional[dict]:
    """Choose the most useful picture: the right car, openly licensed, a clean front or three-quarter view, a decent size."""
    tokens = [t for t in re.findall(r"[a-z0-9]+", label.lower())]
    model_tokens = tokens[1:] or tokens   # drop the make: the model words must appear in the file name
    best, best_score = None, 0.0
    for r in results:
        title = r["title"].lower()
        if not r.get("thumb") or BAD_TITLE.search(title) or not GOOD_LICENSE.match(r.get("license", "")):
            continue
        if not all(t in re.findall(r"[a-z0-9]+", title) for t in model_tokens):
            continue
        w, h = r.get("w", 0), r.get("h", 0)
        if w < 900 or h < 500:
            continue
        score = 1.0
        if "front" in title: score += 3
        if re.search(r"three-quarter|front right|front left|front view|3/4", title): score += 1.5
        if 1.3 <= w / max(h, 1) <= 1.9: score += 1
        if w >= 1600: score += 0.5
        if re.search(r"\b(19[0-8]\d|199\d)\b", title): score -= 1   # prefer recent cars over museum pieces
        if year:   # the customer's model year: a photo of that year (or the same generation, within 2 years) looks right
            years = [int(y) for y in re.findall(r"\b((?:19|20)\d\d)\b", title)]
            if year in years: score += 4
            elif any(abs(y - year) <= 2 for y in years): score += 2
            elif years and min(abs(y - year) for y in years) >= 6: score -= 2
        if score > best_score:
            best, best_score = r, score
    return best


def lookup(vehicle_label: str, year: Optional[int] = None, *, search=_commons_search, download=_get) -> dict:
    """Returns {"url","author","license","source","exact"}. May block for a few seconds the first time; never raises."""
    label = clean_label(vehicle_label)
    if not label:
        return {}
    b = bundled_slug(label)
    if b:
        return {"url": f"/cars/{b}-m.webp", "cutout": False, "exact": True, **bundled_credit(b)}   # a full photograph, same look for every model
    slug = slugify(label) + (f"-{year}" if year else "")
    img, meta = cache_dir() / f"{slug}.webp", cache_dir() / f"{slug}.json"   # small WebP: loads fast on a phone

    def found() -> dict:
        c = json.loads(meta.read_text())
        return {"url": f"/api/car-photos/{slug}.webp", "cutout": False, "exact": True, **{k: v for k, v in c.items() if k not in ("cut_tried",)}}

    if img.is_file() and meta.is_file():
        return found()
    if meta.is_file():
        m = json.loads(meta.read_text())
        if m.get("none") and time.time() - m.get("at", 0) < 86400:   # nothing found recently: do not hammer Commons
            return {}
    with _LOCK:
        lock = _BUSY.setdefault(slug, threading.Lock())
    with lock:
        if img.is_file() and meta.is_file():
            return found()
        try:
            best = None
            for q in ([f"{label} {year} front"] if year else []) + [f"{label} front", label]:   # next query if this one has no usable picture
                best = pick_best(label, search(q) or [], year)
                if best:
                    break
            if not best:
                meta.write_text(json.dumps({"none": True, "at": time.time()}))
                return {}
            im = Image.open(io.BytesIO(download(best["thumb"]))).convert("RGB")
            im.thumbnail((1100, 1100))
            im.save(img, "WEBP", quality=76, method=6)
            credit = {"author": best["author"][:80] or "Wikimedia contributor", "license": best["license"], "source": best["source"]}
            meta.write_text(json.dumps(credit))
            return found()
        except Exception:
            LOG.warning("car photo lookup failed for %r", label, exc_info=True)   # network down or rate limited: try again next time
            return {}
