#!/usr/bin/env bash
# One certificate that your phone can trust, so Safari stops warning. Safe to re-run (for example after the Wi-Fi address changes).
# The private key of this little certificate authority stays inside services/inspection/var/mkcert (git-ignored). Nothing is added
# to this Mac's own trust store.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v mkcert >/dev/null || { echo "Install mkcert first:  brew install mkcert"; exit 1; }
export CAROOT="$PWD/services/inspection/var/mkcert"; mkdir -p "$CAROOT"
IP="${PS03_LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')}"
HOST="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"
mkcert -cert-file "$CAROOT/cert.pem" -key-file "$CAROOT/key.pem" localhost 127.0.0.1 ::1 "$IP" "$HOST" 2>&1 | grep -v "not installed in the system trust store" || true
echo "$IP $HOST" > "$CAROOT/names.txt"
echo "Certificate ready for: localhost, $IP, $HOST"
