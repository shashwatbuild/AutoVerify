#!/usr/bin/env bash
# Live development on your phone: edit a file here, the phone page updates by itself.
# Starts the API (auto-reloads on code changes) and the web app (hot reload) with its own demo data, so the stable
# HTTPS copy on port 8443 is left alone. The phone must be on the same Wi-Fi as this computer.
set -euo pipefail
cd "$(dirname "$0")/.."
IP="${PS03_LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')}"
export PS03_DATA_DIR="$PWD/services/inspection/var-dev"
mkdir -p "$PS03_DATA_DIR"
HOSTN="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"
if [ -f services/inspection/var/mkcert/cert.pem ]; then
  echo "Open on your phone:  https://$HOSTN:5173/login   (or https://$IP:5173/login). No warning once the phone trusts the certificate."
else
  echo "Open on your phone:  https://$IP:5173/login   (Safari warns: run  bash infra/trust_phone.sh  once to stop that)"
fi
echo "Laptop view:         https://$IP:5173/demo"
trap 'kill 0' EXIT
(cd services/inspection && PS03_SEED_REVIEW_DEMO=1 PS03_ENV=dev exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload --reload-dir app) &
cd apps/web
PS03_API=http://127.0.0.1:8001 exec npx vite --host --port 5173 --strictPort
