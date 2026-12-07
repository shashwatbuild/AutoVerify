"""Local load test of the real scan path: sign in -> start inspection -> upload ONE manual photo (+ placeholder clip) -> Analyze -> wait for the job.

Each simulated user is a separate customer. Run it ONLY against a local or staging server you own (never production):
  PS03_ENV=dev PS03_DEMO_MODE=1 PS03_DATA_DIR=<fresh dir> services/inspection/.venv/bin/python -m uvicorn app.main:app --port 8123   (from services/inspection)
  PS03_DATA_DIR=<the same dir> services/inspection/.venv/bin/python evaluation/load_test.py --base http://127.0.0.1:8123 --levels 1,2,4,8 --users-per-level 8 --server-pid <pid>

A real inspection needs 12 views (plate and number reads cannot pass with a placeholder clip), so each simulated user captures FOUR exterior views
(LEFT_SIDE, RIGHT_SIDE, FRONT_LEFT_45, REAR_RIGHT_45) and the attempt's required views are set to those four directly in the local database. So one user = 4 jobs = 4 model runs.

It reports, per concurrency level: completed, failed or timed out, end-to-end seconds (upload+queue+analysis) median/p95/max, throughput, and the server's
peak memory (RSS, sampled from `ps`). "Concurrent active scans" here are scans submitted at the same instant, not registered users.
The photos are real third-party labelled images (benchmark/external); the clip is a generated placeholder. Findings are not scored here.
"""
from __future__ import annotations

import argparse, io, json, os, random, statistics, subprocess, sys, threading, time, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
from app.media import FFMPEG  # noqa: E402

IMAGES = ROOT / "benchmark/external/car-damages/File1/img"


def photos(n):
    out = []
    for path in sorted(IMAGES.iterdir()):
        with Image.open(path) as im:
            if im.width <= im.height or min(im.size) < 480:
                continue
            buf = io.BytesIO(); im.convert("RGB").save(buf, "JPEG", quality=95)
            out.append((buf.getvalue(), im.size))
        if len(out) == n:
            break
    return out


def clip(photo: bytes):
    """A 3 s clip made from one labelled photo. (A generated test pattern is correctly rejected by the app as a screen replay.)"""
    tmp = Path(os.environ.get("TMPDIR", "/tmp")); still = tmp / "ps03-load-still.jpg"; mp4 = tmp / "ps03-load-clip.mp4"; still.write_bytes(photo)
    subprocess.run([FFMPEG, "-v", "error", "-y", "-loop", "1", "-i", str(still), "-t", "3", "-r", "5", "-vf", "scale=1280:-2,format=yuv420p", "-pix_fmt", "yuv420p", str(mp4)], check=True)
    return mp4.read_bytes()


def meta(cid, shot, size):
    return dict(capture_id=cid, requested_shot=shot, target_id=f"{shot}:overview", classification="overview", purpose="overview", panel=None, captured_at="2026-11-15T10:00:00Z",
                video_offset_ms=500, section_offset_ms=500, width=size[0], height=size[1], quality={"luma": .5, "sharp": 100, "glare": 0, "clipped": 0, "dark": 0, "flow": .01},
                quality_passed=True, verification_method="user_confirmed", heuristic_view_match=None, trigger="manual", source="image_capture", region={"x": 0, "y": 0, "w": 1, "h": 1},
                replaces_capture_id=None, model_id=None)


VIEWS = ["LEFT_SIDE", "RIGHT_SIDE", "FRONT_LEFT_45", "REAR_RIGHT_45"]


def one_user(base, shots, video, timeout, db):
    t0 = time.perf_counter(); result = {"ok": False, "stage": "start"}
    try:
        with httpx.Client(base_url=base, timeout=60) as c:
            mobile = random.choice("6789") + "".join(random.choice("0123456789") for _ in range(9))
            otp = c.post("/api/auth/otp", json={"mobile": mobile}).json()["demo_otp"]
            login = c.post("/api/auth/login", json={"mobile": mobile, "otp": otp}).json()
            h = {"Authorization": "Bearer " + login["token"]}; cid = login["case"]["case_id"] if "case" in login else login.get("case_id")
            aid = c.post(f"/api/cases/{cid}/attempts", headers=h).json()["attempt_id"]
            attempt = db.get("attempts", aid); attempt["required_shots"] = VIEWS; db.put("attempts", aid, attempt)   # local-database shortcut, see the docstring
            result["stage"] = "upload"; t_up = time.perf_counter()
            for shot, (photo, size) in zip(VIEWS, shots):
                capture = str(uuid.uuid4())
                r = c.post(f"/api/attempts/{aid}/scans", headers=h, data={"shot_code": shot, "request_id": str(uuid.uuid4()), "defer_analysis": "true", "photo_metadata": json.dumps([meta(capture, shot, size)]),
                           "capture_hints": json.dumps({"captureProtocol": "manual-single-v1"})}, files=[("video", ("scan.mp4", video + uuid.uuid4().bytes)), ("photos", (capture + ".jpg", photo, "image/jpeg"))])
                if r.status_code != 202:
                    result.update(error=f"upload {r.status_code}"); return result
            result["stage"] = "analyze"; t_an = time.perf_counter()
            if c.post(f"/api/attempts/{aid}/scans/analyze", headers=h).status_code != 202:
                result.update(error="analyze rejected"); return result
            while time.perf_counter() - t0 < timeout:
                jobs = c.get(f"/api/attempts/{aid}/scans", headers=h).json()
                if len(jobs) == len(VIEWS) and all(j["status"] in ("complete", "retake", "error") for j in jobs):
                    result.update(ok=all(j["status"] == "complete" and j["ai_status"] == "complete" for j in jobs), status=",".join(sorted({j["status"] for j in jobs})),
                                  findings=sum(len(j.get("findings", [])) for j in jobs), upload_s=round(t_an - t_up, 2), analysis_wait_s=round(time.perf_counter() - t_an, 2)); return result
                time.sleep(0.25)
            result.update(error="timeout")
    except Exception as exc:
        result.update(error=type(exc).__name__)
    finally:
        result["total_s"] = round(time.perf_counter() - t0, 2)
    return result


def rss_mb(pid):
    try:
        return int(subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)]).split()[0]) / 1024
    except Exception:
        return 0.0


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--base", required=True); ap.add_argument("--levels", default="1,2,4,8"); ap.add_argument("--users-per-level", type=int, default=8)
    ap.add_argument("--timeout", type=int, default=180); ap.add_argument("--server-pid", type=int, default=0); a = ap.parse_args()
    if not a.base.startswith(("http://127.0.0.1", "http://localhost")):
        sys.exit("Refusing to load-test anything but a local server.")
    from app.main import db   # the same data directory as the server (PS03_DATA_DIR)
    pool = photos(60); video = clip(pool[0][0])
    report = []; used = 0
    for level in [int(x) for x in a.levels.split(",")]:
        peak = [rss_mb(a.server_pid)] if a.server_pid else [0.0]; stop = threading.Event()
        def sample():
            while not stop.is_set():
                peak[0] = max(peak[0], rss_mb(a.server_pid)); time.sleep(0.5)
        if a.server_pid: threading.Thread(target=sample, daemon=True).start()
        batch = [[pool[(used + i * len(VIEWS) + k) % len(pool)] for k in range(len(VIEWS))] for i in range(a.users_per_level)]; used += a.users_per_level * len(VIEWS)
        started = time.perf_counter()
        with ThreadPoolExecutor(max_workers=level) as ex:
            results = list(ex.map(lambda shots: one_user(a.base, shots, video, a.timeout, db), batch))
        wall = time.perf_counter() - started; stop.set()
        done = [r for r in results if r["ok"]]; totals = sorted(r["total_s"] for r in done)
        row = {"concurrent_active_scans": level, "users": len(results), "completed": len(done), "failed": [r.get("error") or r.get("status") for r in results if not r["ok"]],
               "e2e_s_median": round(statistics.median(totals), 2) if totals else None, "e2e_s_p95": round(totals[min(len(totals) - 1, int(0.95 * len(totals)))], 2) if totals else None,
               "e2e_s_max": totals[-1] if totals else None, "throughput_inspections_per_min": round(60 * len(done) / wall, 1), "model_runs_per_min": round(60 * len(done) * len(VIEWS) / wall, 1), "server_peak_rss_mb": round(peak[0]) if a.server_pid else None}
        report.append(row); print(json.dumps(row), flush=True)
    out = ROOT / "evaluation/results/load_test.json"; out.write_text(json.dumps({"base": a.base, "levels": report}, indent=1)); print("wrote", out)


if __name__ == "__main__":
    main()
