"""Numbers read from chassis and odometer photos, kept with the analysis for the reviewer. Advisory only."""
import logging

from .schemas import ShotCode

LOG = logging.getLogger(__name__)


def read_numbers(shot: ShotCode, photos: list[dict], storage) -> list[dict]:
    """One row per stored photo: what the OCR read (or why it could not), tied to the capture ID. Never raises, never logs the number."""
    from . import identity_ocr
    kind = "chassis" if shot is ShotCode.CHASSIS_NUMBER else "odometer"
    reader = identity_ocr.read_chassis_last6 if kind == "chassis" else identity_ocr.read_odometer
    rows = []
    for photo in photos:
        row = {"capture_id": photo.get("capture_id"), "kind": kind, "readable": False, "text": None, "full_text": None, "confidence": None, "candidates": [], "reason": None}
        try:
            result = reader(storage.path(photo["key"]).read_bytes())
            row.update(readable=bool(result.get("readable")), text=result.get("text"), full_text=result.get("full_text"), confidence=result.get("confidence"),
                       candidates=(result.get("candidates") or [])[:3], reason=result.get("reason"))
        except Exception:
            LOG.exception("Number read failed for a %s photo", kind)   # the exception text, not the image or the number
            row["reason"] = "READ_FAILED"
        rows.append(row)
    return rows
