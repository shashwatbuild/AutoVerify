"""Turns raw per-image detections into physical findings without double counting.

A close-up and a full view of the same spot are different pictures, so raw box coordinates are never compared across images.
What we can say safely is a LOWER BOUND: if one image shows two scratches, there are at least two scratches, however many other
images show the same ones. Matching across images is by damage type and rank only (we have no visual correspondence), so any
merge across images is marked `verified_correspondence: false` and, where the counts could hide a real second damage, `needs_review`.
Raw detections are always kept by the caller; each merged finding lists exactly which of them it came from.
"""
from __future__ import annotations

import hashlib
from collections import defaultdict


def _id(shot: str, label: str, k: int, frames: list[int]) -> str:
    return "f_" + hashlib.sha1(f"{shot}:{label}:{k}:{sorted(frames)}".encode()).hexdigest()[:10]


def associate(shot: str, detections: list[dict]) -> list[dict]:
    """detections: dicts with label, confidence, frame, bbox and optionally capture_type. Returns one finding per physical damage."""
    by_label: dict[str, dict[int, list[dict]]] = defaultdict(lambda: defaultdict(list))
    for d in detections:
        by_label[d["label"]][d["frame"]].append(d)
    findings: list[dict] = []
    for label, frames in sorted(by_label.items()):
        ranked = {frame: sorted(items, key=lambda d: -d["confidence"]) for frame, items in sorted(frames.items())}
        physical = max(len(items) for items in ranked.values())   # at least this many separate damages of this type
        for k in range(physical):
            members = [items[k] for items in ranked.values() if len(items) > k]
            best = max(members, key=lambda d: d["confidence"])
            frame_ids = [m["frame"] for m in members]
            across = len(members) > 1
            findings.append({
                "finding_id": _id(shot, label, k, frame_ids), "label": label, "confidence": best["confidence"], "frame": best["frame"], "bbox": best["bbox"],
                "evidence": [{"frame": m["frame"], "bbox": m["bbox"], "confidence": m["confidence"], "capture_type": m.get("capture_type")} for m in members],
                "merged_from": len(members), "verified_correspondence": False if across else None,
                "needs_review": best["confidence"] < 0.9 or across and physical > 1,
                "review_reasons": (["LOW_MODEL_CONFIDENCE"] if best["confidence"] < 0.9 else []) + (["UNVERIFIED_IMAGE_MATCH"] if across and physical > 1 else []),
                "reasoning": (f"{len(members)} images each show a {label.replace('_', ' ')}; matched by type and order only, not by visual correspondence."
                              + (" Several damages of this type exist, so the pairing may be wrong." if physical > 1 else "") if across
                              else "Seen in one image."),
            })
    return findings
