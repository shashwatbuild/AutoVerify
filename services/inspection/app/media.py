"""Decode-based media verification using a bundled ffmpeg (imageio-ffmpeg wheel).

The phone's recorder clock is only a hint. A timestamp becomes *verified* when the decoded video
frame at that offset visually matches the still the phone saved for the shot.
"""
from __future__ import annotations

import io
import re
import subprocess
from pathlib import Path
from typing import Optional

import imageio_ffmpeg
from PIL import Image

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
W, H = 64, 48
MATCH_MAX_DIFF = 6.0  # mean abs gray difference (0-255) at 64x48 for "same frame". Calibrate on real phones.


def decode_duration_ms(path: Path) -> Optional[int]:
    """Full decode to null. Returns decoded length, or None if the file cannot be decoded.

    Browser MediaRecorder output is variable-frame-rate with non-monotonic timestamps, which makes
    ffmpeg print warnings. Warnings are fine; a non-zero exit or zero decoded frames is not.
    """
    p = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-v", "error", "-i", str(path), "-an", "-fps_mode", "passthrough",
                        "-f", "null", "-progress", "pipe:1", "-"], capture_output=True, text=True, timeout=180)
    frames = re.findall(r"^frame=(\d+)", p.stdout, re.M)
    times = re.findall(r"out_time_us=(\d+)", p.stdout)
    if p.returncode != 0 or not frames or int(frames[-1]) < 1 or not times or int(times[-1]) <= 0:
        return None
    return int(times[-1]) // 1000


def _gray_at(path: Path, ms: int) -> Optional[bytes]:
    p = subprocess.run([FFMPEG, "-hide_banner", "-v", "error", "-ss", f"{max(ms, 0) / 1000:.3f}", "-i", str(path), "-frames:v", "1",
                        "-vf", f"scale={W}:{H},format=gray", "-f", "rawvideo", "-"], capture_output=True, timeout=60)
    return p.stdout if p.returncode == 0 and len(p.stdout) == W * H else None


def _still_gray(data: bytes) -> bytes:
    return Image.open(io.BytesIO(data)).convert("L").resize((W, H)).tobytes()


def verify_timestamp(recording: Path, still: bytes, offset_ms: int, duration_ms: int, window_ms: int = 3000, step_ms: int = 250) -> dict:
    """Search +/- window around the recorder offset for the decoded frame that best matches the still.

    MediaRecorder timelines start later than its start event, so a shift of up to a few seconds is normal.
    The reported timestamp is the decoded-video time of the best match, not the recorder-clock hint.
    """
    ref = _still_gray(still)
    best: Optional[tuple[float, int]] = None
    for delta in range(-window_ms, window_ms + 1, step_ms):
        t = offset_ms + delta
        if t < 0 or t > duration_ms:
            continue
        g = _gray_at(recording, t)
        if g is None:
            continue
        diff = sum(abs(a - b) for a, b in zip(g, ref)) / len(ref)
        if best is None or diff < best[0]:
            best = (diff, t)
    if best is None:
        return {"verified": False, "reason": "no decodable frame near offset", "recorder_offset_ms": offset_ms}
    diff, t = best
    return {"verified": diff <= MATCH_MAX_DIFF, "verified_offset_ms": t, "recorder_offset_ms": offset_ms,
            "delta_ms": t - offset_ms, "mean_abs_diff": round(diff, 2)}


def make_playback(src: Path, dst: Path, mime: str) -> Optional[int]:
    """Lossless remux for reviewer playback (no re-encode). Browser MediaRecorder output has no duration or seek index,
    so players cannot scrub or seek reliably. The original recording is never modified. Returns decoded ms or None."""
    args = [FFMPEG, "-hide_banner", "-v", "error", "-y", "-fflags", "+genpts", "-i", str(src), "-c", "copy"]
    if "mp4" in mime:
        args += ["-movflags", "+faststart", "-f", "mp4"]
    else:
        args += ["-f", "webm"]
    p = subprocess.run(args + [str(dst)], capture_output=True, timeout=180)
    if p.returncode != 0 or not dst.exists():
        dst.unlink(missing_ok=True)
        return None
    dur = decode_duration_ms(dst)
    if dur is None:
        dst.unlink(missing_ok=True)
    return dur


def declared_duration_ms(path: Path) -> Optional[int]:
    """Duration written in the container header (what a player shows). None when absent, as in raw MediaRecorder output."""
    p = subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True, timeout=30)
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", p.stderr)
    if not m:
        return None
    return int((int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))) * 1000)
