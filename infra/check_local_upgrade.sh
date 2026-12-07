#!/usr/bin/env bash
# Local verification only: no Git writes, remote deploys, or message delivery.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd apps/web && npm test -- --reporter=dot && npm run build)
(cd services/inspection && .venv/bin/python -m pytest -q)
services/inspection/.venv/bin/python evaluation/replay.py
services/inspection/.venv/bin/python evaluation/blind.py
