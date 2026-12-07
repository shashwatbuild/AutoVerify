#!/usr/bin/env bash
# Reproduce every Day 5 number. From the repo root:  evaluation/run_all.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PY=services/inspection/.venv/bin/python
echo "== 1. gold-input rules replay";   $PY evaluation/replay.py | head -3
echo "== 2. blind 420 run (separate)";  $PY evaluation/blind.py | head -2
echo "== 3. real-video benchmark";      $PY evaluation/video_benchmark.py
echo "== 4. real inference";            $PY evaluation/real_inference.py
echo "== 5. device ledger";             $PY evaluation/corroborate_device.py
echo "== 5b. live HTTPS rehearsal (needs infra/run_https.sh running; skipped otherwise)"
if curl -sk -o /dev/null https://localhost:8443/api/health; then $PY evaluation/reset_rehearsal.py && $PY evaluation/rehearsal.py | tail -1; else echo "server not running: rehearsal skipped"; fi
echo "== 6. tests (includes T1-T10 acceptance)"
(cd services/inspection && .venv/bin/python -m pytest -q 2>&1 | tail -1 | tee ../../evaluation/results/test_summary.txt)
echo "== 7. scorecard";                 $PY evaluation/scorecard.py >/dev/null && echo "written evaluation/results/DAY6_SCORECARD.md"
