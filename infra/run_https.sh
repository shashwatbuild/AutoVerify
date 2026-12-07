#!/usr/bin/env bash
# Serves UI + API over HTTPS on this machine so a phone on the same Wi-Fi can open the camera.
# Self-signed certificate: the phone shows a warning once. Nothing leaves your network.
set -euo pipefail
cd "$(dirname "$0")/.."
IP="${PS03_LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')}"
TLS=services/inspection/var/tls
if [ -f services/inspection/var/mkcert/cert.pem ]; then TLS=services/inspection/var/mkcert; fi   # a certificate the phone can trust (infra/make_trusted_cert.sh)
mkdir -p "$TLS"
if [ "$TLS" = services/inspection/var/tls ] && { [ ! -f "$TLS/cert.pem" ] || ! grep -q "$IP" "$TLS/ip.txt" 2>/dev/null; }; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout "$TLS/key.pem" -out "$TLS/cert.pem" \
    -subj "/CN=ps03-local" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:$IP" 2>/dev/null
  echo "$IP" > "$TLS/ip.txt"
fi
(cd apps/web && npm run build >/dev/null)
echo "Open on your phone:  https://$IP:8443/camtest   then   https://$IP:8443/c/demo-clean-0001"
echo "Staff console:       https://$IP:8443/review   (tokens are in .env: PS03_REVIEWER_TOKEN, PS03_FRAUD_TOKEN)"
cd services/inspection
exec env PS03_SEED_REVIEW_DEMO=1 PS03_ENV=dev .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8443 \
  --ssl-keyfile "${TLS#services/inspection/}/key.pem" --ssl-certfile "${TLS#services/inspection/}/cert.pem"
