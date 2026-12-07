"""Loads versioned configs from <repo>/configs. Source documents are never modified."""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel


def repo_root() -> Path:
    env = os.environ.get("PS03_REPO_ROOT")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[3]


def config_dir() -> Path:
    return Path(os.environ.get("PS03_CONFIG_DIR", repo_root() / "configs"))


class Thresholds(BaseModel):
    version: str
    lighting_min: float
    blur_max: float
    capture_age_max_hours: float
    dark_shot_aggregate: int
    idv_max_inr: int
    frame: dict = {}


@lru_cache
def thresholds() -> Thresholds:
    data = json.loads((config_dir() / "thresholds.json").read_text())
    return Thresholds(**{k: v for k, v in data.items() if k in Thresholds.model_fields})


@lru_cache
def messages() -> dict:
    return json.loads((config_dir() / "messages.json").read_text())


@lru_cache
def shots_config() -> dict:
    return json.loads((config_dir() / "shots.json").read_text())


def shot_titles() -> dict[str, str]:
    return {s["code"]: s["title"] for s in shots_config()["shots"]}
