"""Decide whether a platform (iPhone/iOS, Android) is VERIFIED, from what the server actually recorded.

A device counts as verified only when ONE stored attempt shows ALL of:
  capture   real-device user agent (not a synthetic stream), 12 shots captured (none skipped)
  upload    a completed resumable upload whose assembled sha256 matches the stored recording, and a finalize
  decode    the recording decodes on the server (decoded duration present)
  playback  a reviewer/staff EVIDENCE_ACCESS event on that recording after the upload
and the server access log agrees: finalize 200, chunk PUTs 200, and an evidence GET 200/206 for the recording.
Missing any item leaves the platform PENDING with the exact missing items listed.

Run:  services/inspection/.venv/bin/python evaluation/corroborate_device.py [--log services/inspection/var-server.log]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).resolve().parent / "results"
PLATFORMS = ["iOS (iPhone Safari)", "Android (Chrome)"]


def classify(ua: str) -> str | None:
    if not ua:
        return None
    if re.search(r"iPhone|iPad|iPod", ua):
        return "iOS (iPhone Safari)" if "CriOS" not in ua and "FxiOS" not in ua else "iOS (other browser)"
    if "Android" in ua and "Chrome/" in ua and "Mobile" in ua:
        return "Android (Chrome)"
    return "other"


def log_counts(log: str, attempt_id: str, upload_id: str | None, media_id: list[str] | None) -> dict:
    def n(pattern):
        return len(re.findall(pattern, log))
    return {
        "finalize_200": n(rf'POST /api/attempts/{re.escape(attempt_id)}/finalize HTTP/1\.\d" 200'),
        "chunk_puts_200": n(rf'PUT /api/uploads/{re.escape(upload_id)}/chunks/\d+ HTTP/1\.\d" 200') if upload_id else 0,
        "upload_complete_200": n(rf'POST /api/uploads/{re.escape(upload_id)}/complete HTTP/1\.\d" 200') if upload_id else 0,
        "evidence_gets_200_206": sum(n(rf'GET /api/evidence/{re.escape(mid)}[^ ]* HTTP/1\.\d" (?:200|206)') for mid in media_id) if media_id else 0,
        "chunk_puts_failed": n(rf'PUT /api/uploads/{re.escape(upload_id)}/chunks/\d+ HTTP/1\.\d" (?:4|5)\d\d') if upload_id else 0,
    }


def evaluate_attempt(att: dict, uploads: dict, media: dict, log_text: str | None) -> dict:
    man = att.get("manifest") or {}
    dev = man.get("device") or {}
    plat = classify(dev.get("ua", ""))
    miss: list[str] = []
    captured = [m for m in man.get("marks", []) if m["method"] != "skipped"]
    if not dev.get("ua"):
        miss.append("no user agent recorded (capture predates Day 5 or not from the app)")
    if dev.get("synthetic_stream"):
        miss.append("synthetic stream, not a camera")
    if not dev.get("mobile"):
        miss.append("not a mobile browser")
    if len(captured) < 12:
        miss.append(f"only {len(captured)} of 12 shots captured")
    up = uploads.get(att.get("upload_id") or "", {})
    rec = media.get(att.get("recording_media_id") or "", {})
    if not att.get("upload_id") or up.get("status") != "complete":
        miss.append("no completed resumable upload")
    elif rec.get("sha256") != up.get("sha256"):
        miss.append("stored recording checksum does not match the upload session")
    if att.get("decoded_duration_ms") is None:
        miss.append("server could not decode the recording")
    fin = next((e for e in att.get("audit", []) if e["event"] == "FINALIZED_UPLOAD"), None)
    if not fin:
        miss.append("no finalize event")
    plays = [e for e in att.get("audit", []) if e["event"] == "EVIDENCE_ACCESS" and e.get("kind") in ("recording", "playback") and e.get("media_id") in (att.get("recording_media_id"), att.get("playback_media_id"))
             and (not fin or e["at"] >= fin["at"])]
    if not plays:
        miss.append("no reviewer playback of the recording recorded")
    logc = None
    if log_text is None:
        miss.append("server log not supplied")
    else:
        logc = log_counts(log_text, att["attempt_id"], att.get("upload_id"), [x for x in (att.get("recording_media_id"), att.get("playback_media_id")) if x])
        if not logc["finalize_200"]:
            miss.append("server log has no successful finalize for this attempt")
        if att.get("upload_id") and not logc["chunk_puts_200"]:
            miss.append("server log has no chunk uploads for this upload")
        if not logc["evidence_gets_200_206"]:
            miss.append("server log has no successful evidence GET for the recording")
    return {"attempt_id": att["attempt_id"], "case": att["case_id"], "platform": plat, "user_agent": dev.get("ua", "")[:160],
            "recording_mime": man.get("mime_type"), "shots_captured": len(captured), "decoded_duration_ms": att.get("decoded_duration_ms"),
            "timestamps_verified": sum(1 for v in att.get("timestamp_checks", {}).values() if v.get("verified")), "playback_events": len(plays),
            "log": logc, "missing": miss, "verified": not miss}


def load_store() -> tuple[list[dict], dict, dict]:
    sys.path.insert(0, str(ROOT / "services" / "inspection"))
    from app.storage import JsonStore
    store = JsonStore()
    return store.list("attempts"), {x["upload_id"]: x for x in store.list("uploads")}, {x["media_id"]: x for x in store.list("media")}


def ledger(attempts, uploads, media, log_text) -> dict:
    evals = [evaluate_attempt(a, uploads, media, log_text) for a in attempts if a.get("manifest")]
    out = {}
    for p in PLATFORMS:
        mine = [e for e in evals if e["platform"] == p]
        ok = [e for e in mine if e["verified"]]
        out[p] = {"status": "VERIFIED" if ok else "PENDING", "attempts_seen": len(mine), "verified_attempt": ok[0]["attempt_id"] if ok else None,
                  "best_attempt_missing": (min(mine, key=lambda e: len(e["missing"]))["missing"] if mine else ["no capture from this platform has reached the server"])}
    return {"platforms": out, "attempts_evaluated": len(evals), "details": evals}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=str(ROOT / "services" / "inspection" / "var-server.log"))
    args = ap.parse_args()
    log_text = Path(args.log).read_text(errors="replace") if Path(args.log).exists() else None
    res = ledger(*load_store(), log_text)
    OUT.mkdir(exist_ok=True)
    (OUT / "device_ledger.json").write_text(json.dumps(res, indent=2))
    md = ["# Device ledger (D2: capture, upload, reviewer playback)", "", "A platform is VERIFIED only when one stored attempt and the server log both show all of it.", "",
          "| platform | status | attempts seen | verified attempt | what is missing (best attempt) |", "|---|---|---|---|---|"]
    for p, v in res["platforms"].items():
        md.append(f"| {p} | **{v['status']}** | {v['attempts_seen']} | {v['verified_attempt'] or '-'} | {'; '.join(v['best_attempt_missing'])} |")
    md += ["", f"Attempts evaluated: {res['attempts_evaluated']}. Log file used: {'yes' if log_text is not None else 'no (not found)'}", "",
           "Reproduce: `services/inspection/.venv/bin/python evaluation/corroborate_device.py`", ""]
    (OUT / "device_ledger.md").write_text("\n".join(md))
    for p, v in res["platforms"].items():
        print(f"{p}: {v['status']} (attempts seen {v['attempts_seen']}) missing: {v['best_attempt_missing'][:3]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
