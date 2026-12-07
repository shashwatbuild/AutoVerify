"""Local identity pass (RapidOCR, PaddleOCR models via ONNX, CPU). Nothing here leaves the machine.

Plates are read from the FRONT and REAR stills independently; the chassis last six from the
CHASSIS_NUMBER still. Observed text is kept apart from the declaration. Leading zeros are kept (strings).
An unreadable read is `None`, never a guess. Calibrate on real Indian plates and VIN surfaces before trusting.
"""
from __future__ import annotations

import io
import re
import os
from functools import lru_cache
from typing import Optional

from PIL import Image

from .checks import frame_metrics
from .config import thresholds
from .engine.identity import normalize

PLATE_RE = re.compile(r"^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{3,4}$")
VIN_CHARS = re.compile(r"^[A-HJ-NPR-Z0-9]+$")  # VINs exclude I, O, Q


@lru_cache
def _engine():
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR(intra_op_num_threads=max(1, min(4, int(os.environ.get("PS03_OCR_THREADS", "2")))), inter_op_num_threads=1)


def _lines(data: bytes) -> list[tuple[str, float]]:
    import numpy as np
    arr = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
    res, _ = _engine()(arr)
    return [(str(t), float(c)) for _, t, c in (res or [])]


def read_plate(data: bytes) -> dict:
    th = thresholds().frame
    m = frame_metrics(data)
    out = {"readable": False, "text": None, "confidence": None, "sharpness": m["sharpness"], "candidates": []}
    if m["sharpness"] < th.get("plate_min_sharpness", 15.0):
        out["reason"] = "image too soft for a plate read"
        return out
    best: Optional[tuple[str, float]] = None
    for text, conf in _lines(data):
        n = normalize(text)
        out["candidates"].append({"text": n, "confidence": round(conf, 2)})
        if n and PLATE_RE.match(n) and conf >= th.get("plate_min_confidence", 0.6) and (best is None or conf > best[1]):
            best = (n, conf)
    if best:
        out.update(readable=True, text=best[0], confidence=round(best[1], 2))
    else:
        out["reason"] = "no plate-shaped text with enough confidence"
    return out


def read_chassis_last6(data: bytes) -> dict:
    th = thresholds().frame
    m = frame_metrics(data)
    out = {"readable": False, "text": None, "confidence": None, "sharpness": m["sharpness"], "candidates": []}
    if m["sharpness"] < th.get("plate_min_sharpness", 15.0):
        out["reason"] = "image too soft for a chassis read"
        return out
    best: Optional[tuple[str, float]] = None
    for text, conf in _lines(data):
        n = normalize(text)
        if not n or len(n) < 6:
            continue
        out["candidates"].append({"text": n, "confidence": round(conf, 2)})
        if VIN_CHARS.match(n) and conf >= th.get("plate_min_confidence", 0.6) and (best is None or conf > best[1]):
            best = (n, conf)
    if best:
        out.update(readable=True, text=best[0][-6:], full_text=best[0], confidence=round(best[1], 2))  # last six, zeros kept
    else:
        out["reason"] = "no chassis-shaped text with enough confidence"
    return out


def read_odometer(data: bytes) -> dict:
    """Advisory only. A missing odometer never forces a re-shoot."""
    digits = [re.sub(r"\D", "", t) for t, c in _lines(data) if c >= 0.5]
    best = max(digits, key=len, default="")
    return {"readable": len(best) >= 4, "text": best or None}


# ------------------------------------------------------------------------------------------------ RC (registration certificate)
BH_RE = re.compile(r"^\d{2}BH\d{4}[A-Z]{1,2}$")
_REG_ANY = re.compile(r"[A-Z]{2}[\s\-]?\d{1,2}[\s\-]?[A-Z]{1,3}[\s\-]?\d{3,4}|\d{2}[\s\-]?BH[\s\-]?\d{4}[\s\-]?[A-Z]{1,2}")
_FUELS = ("PETROL", "DIESEL", "CNG", "LPG", "ELECTRIC", "HYBRID")
RC_MIN_CONF = 0.5
_LABELS: dict[str, re.Pattern] = {k: re.compile(v) for k, v in {
    "maker_model": r"^MAKER\s*[/&]\s*MODEL",
    "registration_no": r"^(REGN?\.?\s*(NO|NUMBER)|REGISTRATION\s*(NO|NUMBER)|REG\.?\s*NO)",
    "chassis_no": r"^(CH[A-Z0-9]{0,2}SS?[A-Z0-9]{0,2}S|CHASS?IS|CHASIS|CH\.?\s*NO)\.?\s*(NO|NUMBER)?",   # also OCR slips: "Chassls", "Chasss"
    "engine_no": r"^(ENGINE|ENG\.?)\s*(NO|NUMBER)?",
    "registration_date": r"^(DATE\s*OF\s*(REGN?|REGISTRATION)\.?|REGN?\.?\s*DATE|REG\.?\s*DATE|REGISTRATION\s*DATE)",
    "owner_name": r"^(OWNER'?S?\s*(NAME)?(?![A-Z])|NAME\s*OF\s*OWNER|REGISTERED\s*OWNER|REGD\.?\s*OWNER)",
    "model": r"^(MODEL|MAKER'?S?\s*CLASS|MFR'?S?\s*MODEL)",
    "maker": r"^(MAKER|MANUFACTUR[AE]R|MFR)'?S?\s*(NAME)?",
    "fuel": r"^FUEL(\s*USED|\s*TYPE)?",
    "colour": r"^COL(OU)?R",
}.items()}
_RC_FIELDS = ("registration_no", "chassis_no", "engine_no", "maker", "model", "fuel", "colour", "registration_date", "owner_name")


def _label_of(text: str) -> Optional[tuple[str, str]]:
    up = re.sub(r"\s+", " ", text.strip().upper())
    up = re.sub(r"^[^A-Z0-9]+", "", up)
    for field, pat in _LABELS.items():
        m = pat.match(up)
        if m:
            rest = re.sub(r"^[\s:\-\.\)/]+", "", up[m.end():]).strip()
            rest = re.sub(r"^(NO|NUMBER)\b\.?[\s:\-]*", "", rest).strip()   # "Model No." -> "", not "NO."
            return field, rest
    return None


def _geom(box) -> tuple[float, float, float, float]:
    xs, ys = [p[0] for p in box], [p[1] for p in box]
    return min(xs), max(xs), (min(ys) + max(ys)) / 2, max(ys) - min(ys)


def _value_right_of(lines: list, i: int) -> Optional[tuple[str, float]]:
    """Card layouts put labels in one column and values in the next: take the nearest non-label box on the same row."""
    lx0, lx1, lcy, lh = _geom(lines[i][2])
    best = None
    for j, ln in enumerate(lines):
        if j == i or len(ln) < 3 or _label_of(ln[0]) is not None or len(ln[0].strip()) < 2:
            continue
        x0, _, cy, _ = _geom(ln[2])
        if x0 >= lx1 - 0.5 * lh and abs(cy - lcy) <= 0.6 * lh and x0 - lx1 <= 8 * lh:
            # the best-aligned box wins, nearness breaks ties: on small photos the next row's value is just as far left
            cost = abs(cy - lcy) + 0.05 * max(0.0, x0 - lx1)
            if best is None or cost < best[0]:
                best = (cost, (ln[0], ln[1]))
    return best[1] if best else None


_CORP = {"LTD", "LTD.", "PVT", "PVT.", "INC", "LLP", "CO", "CO."}


def _smart_title(text: str) -> str:
    return " ".join(tok.capitalize() if tok.upper() in _CORP else tok.upper() if (re.search(r"\d", tok) or len(tok) <= 3) else tok.capitalize() for tok in text.split())


def _clean_reg(value: str) -> Optional[str]:
    for m in _REG_ANY.finditer(value.upper()):
        n = normalize(m.group(0))
        if n and (PLATE_RE.match(n) or BH_RE.match(n)):
            return n
    return None


_VIN_FIX = str.maketrans({"I": "1", "O": "0", "Q": "0"})   # VINs never use I, O or Q; OCR reads 1/0 as them all the time


def _vin_like(raw: str) -> Optional[str]:
    """`raw` with I/O/Q folded to 1/0 when it is shaped like a chassis number, else None. The digit count is taken BEFORE folding,
    so words ("INDIANUNION...") never turn into a VIN."""
    s = raw.translate(_VIN_FIX)
    ok = 10 <= len(s) <= 17 and VIN_CHARS.match(s) and sum(c.isdigit() for c in raw) >= 3 and sum(c.isalpha() for c in s) >= 2
    return s if ok else None


def _clean_chassis(value: str) -> Optional[dict]:
    up = value.upper()
    s = re.sub(r"[^A-Z0-9*]", "", up)
    masked = re.search(r"[X*]{3,}([A-Z0-9]+)$", s)
    if masked:
        tail = masked.group(1).translate(_VIN_FIX)
        return {"value": tail, "masked": True, "full": False} if len(tail) >= 6 and VIN_CHARS.match(tail) else None
    if "*" in s:
        return None
    # The whole value first; then its words, and neighbouring pairs (OCR splits a VIN with a space, or glues the next label on).
    toks = re.findall(r"[A-Z0-9]+", up)
    cands = [s] + toks + [a + b for a, b in zip(toks, toks[1:])]
    for c in sorted(dict.fromkeys(cands), key=lambda c: len(c) != 17):   # a full 17-character VIN beats a shorter read
        vin = _vin_like(c)
        if vin:
            return {"value": vin, "masked": False, "full": len(vin) == 17}
    return None


def _clean_date(value: str) -> Optional[str]:
    m = re.search(r"(\d{1,2})\s*[\-/.]\s*(\d{1,2})\s*[\-/.]\s*(\d{4})", value)
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return f"{y:04d}-{mo:02d}-{d:02d}" if 1 <= d <= 31 and 1 <= mo <= 12 and 1980 <= y <= 2100 else None


def _clean(field: str, value: str):
    v = value.strip()
    if field == "registration_no":
        return _clean_reg(v)
    if field == "chassis_no":
        return _clean_chassis(v)
    if field == "engine_no":
        s = re.sub(r"[^A-Z0-9]", "", v.upper())
        return s if 6 <= len(s) <= 17 else None
    if field in ("maker", "model"):
        s = re.sub(r"[^A-Za-z0-9 .+\-/]", "", v).strip()
        return _smart_title(s) if 2 <= len(s) <= 40 else None
    if field == "fuel":
        up = v.upper()
        hit = next((f for f in _FUELS if f in up), None)
        return None if hit is None else ("CNG" if hit in ("CNG", "LPG") else hit.capitalize())
    if field == "colour":
        if any(f in v.upper() for f in _FUELS):   # the fuel row's value, not a colour
            return None
        s = re.sub(r"[^A-Za-z ]", "", v).strip()
        return s.title() if 3 <= len(s) <= 20 else None
    if field == "registration_date":
        return _clean_date(v)
    if field == "owner_name":
        s = re.sub(r"[^A-Za-z .]", "", v).strip()
        return s.title() if 3 <= len(s) <= 60 else None
    return None


_VOCAB = {"MARUTI", "SUZUKI", "INDIA", "LTD", "LIMITED", "PVT", "PRIVATE", "MOTOR", "MOTORS", "HYUNDAI", "TATA", "MAHINDRA", "AND", "HONDA", "CARS", "TOYOTA", "KIRLOSKAR",
          "KIA", "RENAULT", "NISSAN", "SKODA", "AUTO", "VOLKSWAGEN", "FORD", "MG", "JEEP", "BMW", "MERCEDES", "BENZ", "AUDI", "CITROEN", "FIAT", "CHEVROLET", "ISUZU", "SUZUKI",
          # two-wheelers and commercial makers as printed on RCs
          "BAJAJ", "TVS", "HERO", "MOTOCORP", "HONDA", "MOTORCYCLE", "SCOOTER", "YAMAHA", "ROYAL", "ENFIELD", "EICHER", "PIAGGIO", "VEHICLES", "VEHICLE",
          "KAWASAKI", "KTM", "ATHER", "ENERGY", "OLA", "ELECTRIC", "TECHNOLOGIES", "TRIUMPH", "JAWA", "CLASSIC", "LEGENDS", "ASHOK", "LEYLAND", "FORCE",
          "AUTOMOBILES", "AUTOMOTIVE", "INDUSTRIES", "CORPORATION", "COMPANY", "CO"}


def _segment(text: str) -> Optional[str]:
    """OCR often drops the spaces ("MARUTISUZUKIINDIALTD"). Put them back only when known words cover the whole string."""
    up, n = text.upper(), len(text)
    best: list[Optional[list[str]]] = [None] * (n + 1); best[0] = []
    for i in range(1, n + 1):
        for j in range(max(0, i - 10), i):
            if best[j] is not None and up[j:i] in _VOCAB and (best[i] is None or len(best[j]) + 1 < len(best[i])):
                best[i] = best[j] + [up[j:i]]
    return " ".join(_smart_title(w) for w in best[n]) if best[n] else None


def parse_rc(sides: dict[str, list[tuple[str, float]]]) -> dict:
    """Pure parser: OCR lines per side ("front"/"back") -> fields. A field is null when unsure; nothing is guessed."""
    cands: dict[str, list[tuple[object, float, str]]] = {f: [] for f in _RC_FIELDS}
    for source, lines in sides.items():
        for i, line in enumerate(lines):
            text, conf = line[0], line[1]
            lab = _label_of(text)
            if lab:
                field, rest = lab
                vals = [(rest, conf)] if len(rest) >= 2 else []
                if not vals and len(line) >= 3:   # boxes known: the value sits to the right on the same row
                    hit = _value_right_of(lines, i)
                    vals = [hit] if hit else []
                elif not vals:   # no geometry: the value is on the next line (typical for smart cards and screenshots)
                    for j in range(i + 1, min(i + 3, len(lines))):
                        if _label_of(lines[j][0]) is None and len(lines[j][0].strip()) >= 2:
                            vals = [(lines[j][0], lines[j][1])]; break
                for value, vconf in vals:
                    if field == "maker_model":
                        parts = [p.strip() for p in re.split(r"\s*/\s*", value, maxsplit=1)]
                        for f, p in zip(("maker", "model"), parts):
                            cleaned = _clean(f, p)
                            if cleaned is not None:
                                cands[f].append((cleaned, vconf, source))
                        continue
                    cleaned = _clean(field, value)
                    if cleaned is not None and field == "maker" and " " in str(cleaned):   # some spaces kept, some lost ("BAJAJAUTO LTD")
                        cleaned = " ".join((_segment(tok) or tok) if len(tok) >= 6 else tok for tok in str(cleaned).split())
                    if cleaned is not None and field in ("maker", "model", "owner_name") and " " not in str(cleaned) and len(str(cleaned)) >= 10:
                        cleaned = (_segment(str(cleaned)) if field == "maker" else None) or (str(cleaned).upper(), min(vconf, 0.6))   # spaces lost and not recoverable: keep as read, mark unsure
                    if isinstance(cleaned, tuple):
                        cands[field].append((cleaned[0], cleaned[1], source))
                    elif cleaned is not None:
                        cands[field].append((cleaned, vconf, source))
            reg = _clean_reg(text)          # a plate-shaped line counts even without its label
            if reg:
                cands["registration_no"].append((reg, conf * 0.95, source))
            if not lab:                     # so does a full 17-character VIN (engine numbers are shorter), in case its label was misread
                vin = next((v for t in re.findall(r"[A-Z0-9]+", text.upper()) if len(t) == 17 and (v := _vin_like(t))), None)   # one whole word
                if vin:
                    cands["chassis_no"].append(({"value": vin, "masked": False, "full": True}, conf * 0.9, source))
    fields: dict[str, dict] = {}
    for f in _RC_FIELDS:
        ok = [c for c in cands[f] if c[1] >= RC_MIN_CONF]
        best = max(ok, key=lambda c: c[1], default=None)
        seen = max(cands[f], key=lambda c: c[1], default=None)
        if best is None:
            fields[f] = {"value": None, "confidence": round(seen[1], 2) if seen else None, "source": seen[2] if seen else None}
        elif f == "chassis_no":
            fields[f] = {"value": best[0]["value"], "confidence": round(best[1], 2), "source": best[2], "masked": best[0]["masked"], "full": best[0]["full"]}
        else:
            fields[f] = {"value": best[0], "confidence": round(best[1], 2), "source": best[2]}
    reg_date = fields["registration_date"]["value"]
    fields["year"] = {"value": int(reg_date[:4]) if reg_date else None, "confidence": fields["registration_date"]["confidence"] if reg_date else None, "source": "derived"}
    chassis = fields["chassis_no"]["value"]
    return {"fields": fields, "chassis_last6": chassis[-6:] if chassis else None, "chassis_masked": bool(fields["chassis_no"].get("masked")),
            "readable": any(fields[f]["value"] for f in ("registration_no", "chassis_no"))}


def _rc_lines(data: bytes) -> list[tuple[str, float, list]]:
    """OCR an RC with boxes, turning the photo upright first. Cards are often shot sideways or upside down;
    the layout (label column -> value column) only means something when the text runs left to right.
    Orientation is picked by reading WITHOUT the 180-degree classifier: only the upright pass reads well."""
    import math
    import numpy as np
    from PIL import ImageOps
    img = Image.open(io.BytesIO(data)).convert("RGB")
    if np.percentile(np.asarray(img.convert("L")), 99) < 170:   # dim shot (the white card reads grey): stretch it, or values go undetected
        img = ImageOps.autocontrast(img, cutoff=1)

    def run(im):
        res, _ = _engine()(np.asarray(im), use_cls=False)
        return [(str(t), float(c), b) for b, t, c in (res or [])]

    def score(r):
        return sum(c for _, c, _ in r)

    def fit(im, side):   # never larger than `side` on its long edge: OCR memory grows with pixels (free host has 512 MB)
        k = side / max(im.size)
        return im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS) if k < 1 else im

    # Orientation from a small thumbnail: cheap, and only the upright pass reads well without the 180-degree classifier.
    thumb = fit(img, RC_THUMB_SIDE)
    first = run(thumb)
    tall = sum(1 for *_, b in first if _geom(b)[3] > 1.5 * (_geom(b)[1] - _geom(b)[0]))
    if tall > len(first) / 2:
        tries = [(90, run(thumb.rotate(90, expand=True))), (270, run(thumb.rotate(270, expand=True)))]
    elif not first or score(first) / len(first) < 0.85:
        tries = [(180, run(thumb.rotate(180, expand=True)))]
    else:
        tries = []
    rot = max([(0, first), *tries], key=lambda t: score(t[1]))[0]
    up = img.rotate(rot, expand=True) if rot else img
    if max(up.size) < 1000:   # a small photo: enlarge so OCR keeps word spaces ("BAJAJ AUTO", not "BAJAJAUTO")
        k = min(2.0, 1200 / max(up.size))
        up = up.resize((round(up.width * k), round(up.height * k)), Image.LANCZOS)
    up = fit(up, RC_MAX_SIDE)
    best = run(up)

    # Rows only pair up when they are level: straighten and read once more if the card is tilted.
    wide = [b for _, _, b in best if (_geom(b)[1] - _geom(b)[0]) > 3 * _geom(b)[3]]
    angles = sorted(math.degrees(math.atan2(((b[1][1] - b[0][1]) + (b[2][1] - b[3][1])) / 2, ((b[1][0] - b[0][0]) + (b[2][0] - b[3][0])) / 2)) for b in wide)
    skew = angles[len(angles) // 2] if angles else 0.0
    if abs(skew) < 2.0:   # a degree or so pairs fine; only pay for another pass when it matters
        return best
    again = run(fit(up.rotate(skew, expand=True, resample=Image.BICUBIC, fillcolor=(255, 255, 255)), RC_MAX_SIDE))
    return again if score(again) >= 0.9 * score(best) else best


RC_MAX_SIDE = int(os.environ.get("PS03_RC_MAX_SIDE", "1280"))
RC_THUMB_SIDE = 800


def read_rc(front: bytes, back: Optional[bytes] = None) -> dict:
    """RC front (and optionally back) -> fields with confidence. Local OCR only. Unreadable text stays null."""
    sides: dict[str, list] = {}
    for source, data in (("front", front), ("back", back)):
        if not data:
            continue
        try:
            sides[source] = _rc_lines(data)
        except Exception:
            sides[source] = []
    out = parse_rc(sides)
    out["engine"] = "rapidocr-onnx (local)"
    return out
