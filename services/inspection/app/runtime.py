"""Readiness checks for the local build and an explicitly configured single-host pilot."""
import os
from pathlib import Path

from . import assessment
from .storage import data_dir


def readiness():
    root = data_dir().resolve()
    problems = []
    if any(root == p or p in root.parents for p in (Path("/tmp").resolve(), Path("/var/tmp").resolve())):
        problems.append("EPHEMERAL_DATA_DIRECTORY")
    if os.environ.get("PS03_DEMO_MODE", "1") == "1":
        problems.append("DEMO_MODE_ENABLED")
    if os.environ.get("PS03_OPEN_REVIEWER", "0") == "1":
        problems.append("OPEN_REVIEWER_ENABLED")
    if os.environ.get("PS03_VISION_PROVIDER", "fixture") != "gemini" or not os.environ.get("GEMINI_API_KEY") or os.environ.get("PS03_EXTERNAL_VISION_ON_UPLOADS") != "1":
        problems.append("REAL_VISION_NOT_CONFIGURED")
    if not assessment.automation_ready():
        problems.append("AUTOMATION_NOT_VALIDATED")
    return {"storage": "sqlite-wal-and-private-files", "data_directory": str(root), "single_host_only": True,
            "policy_version": assessment.policy()["version"], "automation_enabled": assessment.automation_ready(),
            "pending": problems, "ready_for_automatic_real_vehicle_decisions": not problems}


def validate_startup():
    if os.environ.get("PS03_ENV", "dev") in ("prod", "production"):
        report = readiness()
        forbidden = set(report["pending"]) & {"EPHEMERAL_DATA_DIRECTORY", "DEMO_MODE_ENABLED", "OPEN_REVIEWER_ENABLED"}
        if forbidden:
            raise RuntimeError("Unsafe production configuration: " + ", ".join(sorted(forbidden)))
        for key in ("PS03_SIGNING_SECRET", "PS03_INSURER_KEY", "PS03_WEBHOOK_SECRET"):
            if len(os.environ.get(key, "")) < 32:
                raise RuntimeError(f"Production needs a strong {key}")
