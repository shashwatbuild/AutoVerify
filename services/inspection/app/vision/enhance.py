"""Optional, mild exposure/contrast variants used as EXTRA inference inputs. The original image is never replaced or stored over.

No sharpening, super-resolution, inpainting or generative repair: those can invent texture that looks like damage.
Both functions take and return an RGB uint8 array. They return None when the photo does not need the correction,
so a well-exposed photo costs no extra inference pass.
"""
from __future__ import annotations

import cv2
import numpy as np


def gamma(rgb: np.ndarray) -> np.ndarray | None:
    """Pull mean brightness towards the middle (0.45) when the photo is clearly dark or bright. Gamma is limited to 0.6..1.6."""
    luma = float(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).mean()) / 255.0
    if 0.35 <= luma <= 0.65 or luma <= 0.02 or luma >= 0.98:
        return None
    g = float(np.clip(np.log(0.45) / np.log(luma), 0.6, 1.6))
    table = (np.linspace(0, 1, 256) ** g * 255).astype(np.uint8)
    return cv2.LUT(rgb, table)


def clahe(rgb: np.ndarray) -> np.ndarray:
    """Local contrast on the lightness channel only (clip 2.0, 8x8 tiles), colours untouched."""
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    lab[:, :, 0] = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(lab[:, :, 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)


# ---- "clean": the multi-stage clean-up for dull, dark, noisy or colour-cast photos (evaluation/preprocess_eval.py).
# Each stage acts only when the photo needs it, and the whole chain returns None when nothing needed doing, so a good photo costs no extra pass.
# Measured on 760 labelled photos at confidence 0.70, original + cleaned copy together: dull 3.1 -> 4.3 %, dark 2.9 -> 4.2 %, noisy 0.4 -> 1.5 % of damage found,
# normal photos unchanged; box precision 1-3 points lower. Blurry photos gained little. No sharpening beyond a mild unsharp mask on soft photos.
MAX_SIDE = 1280   # the model sees 640 px, so cleaning at phone resolution only costs time


def _noise_level(rgb: np.ndarray) -> float:
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    return float(np.median(np.abs(gray.astype(np.float32) - cv2.medianBlur(gray, 3))))


def _denoise(rgb: np.ndarray) -> np.ndarray:
    return cv2.fastNlMeansDenoisingColored(rgb, None, 5, 5, 7, 21) if _noise_level(rgb) >= 4 else rgb


def _white_balance(rgb: np.ndarray) -> np.ndarray:
    means = rgb.reshape(-1, 3).mean(0)
    gain = np.clip(means.mean() / np.maximum(means, 1), 0.85, 1.18)   # a strong cast is left alone: a red car is not a colour cast
    return np.clip(rgb * gain, 0, 255).astype(np.uint8) if np.abs(gain - 1).max() > 0.08 else rgb


def _contrast(rgb: np.ndarray) -> np.ndarray:
    low, high = np.percentile(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), (2, 98))
    return clahe(rgb) if high - low < 150 else rgb


def _soft_sharpen(rgb: np.ndarray) -> np.ndarray:
    if cv2.Laplacian(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), cv2.CV_64F).var() >= 120:
        return rgb
    return cv2.addWeighted(rgb, 1.5, cv2.GaussianBlur(rgb, (0, 0), 2), -0.5, 0)


def clean(rgb: np.ndarray) -> np.ndarray | None:
    """Denoise, colour balance, exposure, local contrast, mild sharpen: each only when needed. None when the photo needed none of them."""
    work = rgb
    if max(work.shape[:2]) > MAX_SIDE:
        scale = MAX_SIDE / max(work.shape[:2])
        work = cv2.resize(work, (round(work.shape[1] * scale), round(work.shape[0] * scale)), interpolation=cv2.INTER_AREA)
    out = work
    for stage in (_denoise, _white_balance, lambda a: gamma(a) if gamma(a) is not None else a, _contrast, _soft_sharpen):
        out = stage(out)
    return None if out is work or np.array_equal(out, work) else out


VARIANTS = {"gamma": gamma, "clahe": clahe, "clean": clean}
