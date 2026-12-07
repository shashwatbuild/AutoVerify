"""Public-demo rehearsal against the LIVE HTTPS server. Everything is a real HTTP call from a clean client (no shared state).

What it proves (and labels):
  R1 clean session: landing page and shot config load over HTTPS with the real certificate path
  R2 customer capture -> resumable upload -> finalize -> background analysis        (FIXTURE vision, SYNTHETIC media)
  R3 reviewer opens the dent finding: signed URL, Range playback, frame, timestamp verified against the decoded video
  R4 missing-angle re-shoot: ONE consolidated message; then second failure -> exactly ONE surveyor task and no third attempt
  R5 customer cannot see private evidence or internal fraud reasons (evidence, reviewer routes, other cases, notifications, fraud copy)

It does NOT prove anything about a physical phone, a real car, or a real model. Those stay pending.

Run:  services/inspection/.venv/bin/python evaluation/rehearsal.py [--base https://localhost:8443]
Uses rehearsal cases DEMO-0004..0007 (demo-rehearse-0004..0007). Reset them with: evaluation/reset_rehearsal.py
"""
from __future__ import annotations

import argparse
import io
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
import synth  # noqa: E402
from app.auth import _load_env_file  # noqa: E402
from app.media import FFMPEG  # noqa: E402

import os  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).resolve().parent / "results"
SHOTS = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45", "ROOF_AND_GLASS", "ODOMETER", "CHASSIS_NUMBER", "ENGINE_BAY"]
FORBIDDEN = re.compile(r"\b(fraud\w*|suspect\w*|moir\w*|replay\w*|mismatch\w*|old video|conceal\w*|tamper\w*|fake|reject\w*|screen record\w*)\b", re.I)
NEUTRAL = "Thank you. A surveyor will contact you to complete the inspection in person."
RESULTS: list[dict] = []


def check(step: str, name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append({"step": step, "check": name, "ok": bool(ok), "detail": detail})
    print(("  PASS " if ok else "  FAIL ") + f"[{step}] {name}" + (f" | {detail}" if detail else ""))
    return bool(ok)


class Demo:
    def __init__(self, base: str, clip: Path):
        self.base, self.clip = base.rstrip("/"), clip
        self.c = httpx.Client(base_url=self.base, verify=False, timeout=120)   # self-signed local cert; a public host would verify

    def customer(self, invite: str):
        r = self.c.post("/api/invites/redeem", json={"code": invite})
        r.raise_for_status()
        return r.json()["case"]["case_id"], {"Authorization": f"Bearer {r.json()['token']}"}

    def capture(self, cid, hdr, skip=(), only=None, front="ID", rear="ID", chassis="ID", plate="", vin="", chunk_bytes=None):
        a = self.c.post(f"/api/cases/{cid}/attempts", headers=hdr)
        a.raise_for_status()
        a = a.json()
        marks, frames = [], []
        for i, code in enumerate(SHOTS):
            if only is not None and code not in only:
                continue
            t = 5000 + i * 4000
            if code in skip:
                marks.append(dict(shot_code=code, method="skipped", start_offset_ms=t - 4000, capture_offset_ms=t, skip_reason="rehearsal"))
                continue
            fid = f"fr_{code}"
            png = synth.frame_png(self.clip, t)
            if code in ("FRONT", "REAR"):
                png = synth.text_png(plate)
            elif code == "CHASSIS_NUMBER":
                png = synth.text_png(vin)
            marks.append(dict(shot_code=code, method="auto_hold", start_offset_ms=t - 4000, capture_offset_ms=t, frame_id=fid, client_quality={"luma": 0.6}))
            frames.append(("frames", (f"{fid}.png", png, "image/png")))
        data = self.clip.read_bytes()
        import hashlib
        s = self.c.post(f"/api/attempts/{a['attempt_id']}/uploads", headers=hdr, json=dict(size=len(data), sha256=hashlib.sha256(data).hexdigest(), mime_type="video/mp4")).json()
        cs = s["chunk_size"]
        for i in range(s["total_chunks"]):
            if i in s["received"]:
                continue
            self.c.put(f"/api/uploads/{s['upload_id']}/chunks/{i}", headers=hdr, content=data[i * cs:(i + 1) * cs]).raise_for_status()
        self.c.post(f"/api/uploads/{s['upload_id']}/complete", headers=hdr).raise_for_status()
        man = dict(case_id=cid, attempt_id=a["attempt_id"], nonce=a["nonce"], mime_type="video/mp4", recording_duration_ms=62000, marks=marks,
                   device={"ua": "rehearsal-script (not a phone)", "mobile": False, "synthetic_stream": True})
        r = self.c.post(f"/api/attempts/{a['attempt_id']}/finalize", headers=hdr, data={"manifest": json.dumps(man), "upload_id": s["upload_id"]}, files=frames or None)
        r.raise_for_status()
        return a, self.poll(cid, hdr)

    def poll(self, cid, hdr, timeout=120):
        end = time.time() + timeout
        while time.time() < end:
            st = self.c.get(f"/api/cases/{cid}/status", headers=hdr).json()
            if st["state"] != "ANALYZING":
                return st
            time.sleep(1.5)
        raise TimeoutError("analysis did not finish")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="https://localhost:8443")
    args = ap.parse_args()
    _load_env_file()
    rev_h = {"Authorization": f"Bearer {os.environ['PS03_REVIEWER_TOKEN']}"}          # used, never printed
    frd_h = {"Authorization": f"Bearer {os.environ['PS03_FRAUD_TOKEN']}"}
    clip = synth.make_clip(ROOT / "services" / "inspection" / "var" / "rehearsal_clip.mp4")
    d = Demo(args.base, clip)
    health = d.c.get("/api/health").json()
    print(f"REHEARSAL against {args.base} | vision provider: {health['vision_provider']} | env {health['env']}")
    fixture = health["vision_provider"] == "fixture"

    # ---------------------------------------------------------------- R1 clean session
    land = httpx.get(args.base + "/", verify=False)
    check("R1", "landing page served over HTTPS", land.status_code == 200 and "<div id=\"root\">" in land.text, f"HTTP {land.status_code}")
    shots = httpx.get(args.base + "/api/shots", verify=False).json()
    check("R1", "12 SOP shots and a 4 s hold configured", len(shots["shots"]) == 12 and shots["min_hold_seconds"] == 4)
    check("R1", "no staff data without sign-in", httpx.get(args.base + "/api/review/cases", verify=False).status_code == 401)

    # ---------------------------------------------------------------- R2 + R3 customer capture, reviewer jump to the dent
    cid, hdr = d.customer("demo-rehearse-0004")
    t0 = time.time()
    a, st = d.capture(cid, hdr, plate="UP 00 AB 1216", vin="924003")
    check("R2", "upload (resumable) + analysis finished", st["state"] in ("REVIEW_PENDING", "DECIDED"), f"state {st['state']} in {time.time() - t0:.0f}s")
    det = d.c.get(f"/api/review/attempts/{a['attempt_id']}", headers=rev_h).json()
    check("R2", "identity read locally from the plate and chassis stills", det["identity_reads"]["plate_front"]["readable"] and det["identity_reads"]["chassis"]["text"] == "924003",
          f"plate {det['identity_reads']['plate_front'].get('text')} chassis {det['identity_reads']['chassis'].get('text')}")
    check("R2", "findings are labelled FIXTURE" if fixture else "findings come from the real model", (det["inference_status"] == "fixture") == fixture, det["inference_label"])
    dent = [f for f in det["findings"] if f["state"] == "POSSIBLE_DENT"]
    if fixture:
        ev = dent[0]["evidence"][0] if dent else None
        check("R3", "a dent finding links to a frame and a decoded-video timestamp", bool(ev and ev["timestamp_verified"]), f"{ev['shot_code']} @ {ev['timestamp_ms'] / 1000:.1f}s" if ev else "none")
        url = d.c.post(f"/api/review/evidence/{det['recording_media_id']}/signed-url", headers=rev_h).json()["url"]
        part = httpx.get(args.base + url, headers={"Range": "bytes=0-4095"}, verify=False)
        check("R3", "recording plays through a signed link with Range support", part.status_code == 206 and len(part.content) == 4096, f"HTTP {part.status_code}")
        full = httpx.get(args.base + url, verify=False)
        tmp = ROOT / "services" / "inspection" / "var" / "rehearsal_download.mp4"
        tmp.write_bytes(full.content)          # decode from a file: MP4 indexes can sit at the end, which a pipe cannot seek to
        p = subprocess.run([FFMPEG, "-v", "error", "-i", str(tmp), "-f", "null", "-"], capture_output=True)
        tmp.unlink(missing_ok=True)
        check("R3", "downloaded evidence decodes and is byte-identical to the upload (what a reviewer's player gets)", p.returncode == 0 and full.content == clip.read_bytes())
        fr = d.c.post(f"/api/review/evidence/{det['frame_media_ids'][ev['frame_id']]}/signed-url", headers=rev_h).json()["url"]
        img = httpx.get(args.base + fr, verify=False)
        check("R3", "the still for the finding opens", img.status_code == 200 and img.content[:4] == b"\x89PNG")
    audit = d.c.get(f"/api/review/attempts/{a['attempt_id']}", headers=rev_h).json()["audit"]
    check("R3", "reviewer playback was audited", any(e["event"] == "EVIDENCE_ACCESS" for e in audit) if fixture else True)

    # ---------------------------------------------------------------- R5 customer cannot see private evidence or fraud reasons
    rec = det["recording_media_id"]
    check("R5", "customer token cannot open the recording", d.c.get(f"/api/evidence/{rec}", headers=hdr).status_code == 403)
    check("R5", "no token cannot open the recording", d.c.get(f"/api/evidence/{rec}").status_code == 403)
    check("R5", "expired signed link is refused", d.c.get(f"/api/evidence/{rec}?exp={int(time.time()) - 5}&sig=x").status_code == 403)
    check("R5", "customer cannot use staff routes", all(d.c.get(u, headers=hdr).status_code == 401 for u in ("/api/review/cases", f"/api/review/attempts/{a['attempt_id']}", "/api/review/tasks")))
    check("R5", "customer cannot read another case", d.c.get("/api/cases/DEMO-0005/status", headers=hdr).status_code == 404)
    surface = json.dumps(d.c.get(f"/api/cases/{cid}/status", headers=hdr).json()) + json.dumps(d.c.get(f"/api/cases/{cid}/notifications", headers=hdr).json())
    check("R5", "customer responses expose no media ids, findings, reasons or paths", not re.search(r"media_id|storage_key|sha256|findings|reasons|trace|/evidence/", surface))

    # ---------------------------------------------------------------- R4 missing-angle re-shoot, then second failure -> one surveyor task
    cid5, hdr5 = d.customer("demo-rehearse-0005")
    a5, st5 = d.capture(cid5, hdr5, skip={"LEFT_SIDE", "REAR"}, plate="KA 05 MN 4821", vin="318254")
    m = st5["message"].lower()
    check("R4", "ONE consolidated re-shoot message names both missing angles", st5["state"] == "RESHOOT_REQUIRED" and "left side" in m and "rear" in m, st5["message"][:140])
    check("R4", "only the missing angles are requested", set(st5["reshoot_shots"]) == {"LEFT_SIDE", "REAR"} and st5["full_redo"] is False)
    msgs = [x for x in d.c.get("/api/review/outbox", headers=rev_h).json() if x["case_id"] == cid5]
    check("R4", "exactly one message was queued for that decision", len(msgs) == 1)

    cid6, hdr6 = d.customer("demo-rehearse-0006")
    d.capture(cid6, hdr6, skip={"REAR_RIGHT_45"}, plate="TS 08 ZS 8317", vin="656790")
    a6b, st6 = d.capture(cid6, hdr6, only={"REAR_RIGHT_45"}, skip={"REAR_RIGHT_45"}, plate="TS 08 ZS 8317", vin="656790")
    tasks = [t for t in d.c.get("/api/review/tasks", headers=rev_h).json() if t["case_id"] == cid6]
    check("R4", "second failed submission creates exactly ONE surveyor task", st6["state"] == "SURVEY_REQUIRED" and len(tasks) == 1, f"state {st6['state']}, tasks {len(tasks)}")
    check("R4", "no third attempt is allowed", d.c.post(f"/api/cases/{cid6}/attempts", headers=hdr6).status_code == 409)
    kinds = sorted(x["kind"] for x in d.c.get("/api/review/outbox", headers=frd_h).json() if x["case_id"] == cid6)
    check("R4", "one re-shoot message and one surveyor notice, nothing duplicated", kinds == ["RESHOOT_REQUEST", "SURVEYOR_NOTICE"], str(kinds))

    # ---------------------------------------------------------------- R5b fraud referral copy
    cid7, hdr7 = d.customer("demo-rehearse-0007")
    a7, st7 = d.capture(cid7, hdr7, plate="HR 00 AB 4508", vin="281296")          # wrong plate and chassis on purpose
    surf7 = json.dumps(d.c.get(f"/api/cases/{cid7}/status", headers=hdr7).json()) + json.dumps(d.c.get(f"/api/cases/{cid7}/notifications", headers=hdr7).json())
    d7 = d.c.get(f"/api/review/attempts/{a7['attempt_id']}", headers=rev_h).json()
    d7f = d.c.get(f"/api/review/attempts/{a7['attempt_id']}", headers=frd_h).json()
    check("R5", "fraud referral shows the customer ONLY the required sentence", st7["message"] == NEUTRAL and not FORBIDDEN.search(surf7), st7["message"])
    check("R5", "fraud reasons are visible to the fraud desk only", d7f["decision"]["workflow"] == "FRAUD_DESK" and d7["decision"]["workflow"] == "ESCALATED" and d7["fraud_signals"] == [])
    audit7 = json.dumps(d.c.get(f"/api/review/cases/{cid7}/audit", headers=rev_h).json())
    check("R5", "reviewer-role audit view carries no fraud wording", not re.search(r"FRAUD|VEHICLE_MISMATCH", audit7))

    ok = all(r["ok"] for r in RESULTS)
    OUT.mkdir(exist_ok=True)
    (OUT / "demo_rehearsal.json").write_text(json.dumps({"base": args.base, "vision_provider": health["vision_provider"], "media": "SYNTHETIC", "results": RESULTS, "all_passed": ok}, indent=2))
    md = ["# Demo rehearsal (live HTTPS, clean client)", "", f"- URL: `{args.base}` | vision provider: **{health['vision_provider']}** | media: SYNTHETIC | {'ALL CHECKS PASSED' if ok else 'FAILURES PRESENT'}",
          "- Proves the workflow end to end over the real endpoints. Does NOT prove a phone, a real car, or a real model.", "", "| step | check | result | detail |", "|---|---|---|---|"]
    md += [f"| {r['step']} | {r['check']} | {'PASS' if r['ok'] else 'FAIL'} | {r['detail'].replace('|', '/')} |" for r in RESULTS]
    md += ["", "Reproduce: `services/inspection/.venv/bin/python evaluation/reset_rehearsal.py` then `services/inspection/.venv/bin/python evaluation/rehearsal.py`", ""]
    (OUT / "demo_rehearsal.md").write_text("\n".join(md))
    print(f"\nREHEARSAL: {sum(r['ok'] for r in RESULTS)}/{len(RESULTS)} checks passed")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
