#!/usr/bin/env bash
# One-time step per phone: lets the phone download and trust the certificate authority made by make_trusted_cert.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f services/inspection/var/mkcert/cert.pem ] || bash infra/make_trusted_cert.sh
CAROOT="$PWD/services/inspection/var/mkcert"
IP="$(cut -d' ' -f1 "$CAROOT/names.txt")"
SERVE="$(mktemp -d)"; cp "$CAROOT/rootCA.pem" "$SERVE/rootCA.pem"
cat <<MSG

On the iPhone (same Wi-Fi), do these once:
  1. Open Safari and go to   http://$IP:8099/rootCA.pem      (plain http on purpose)  -> tap Allow.
  2. Settings -> "Profile Downloaded" (top of Settings) -> Install -> Install.
  3. Settings -> General -> About -> Certificate Trust Settings -> switch ON "mkcert ... " (full trust).
After that no browser warning again. This window serves the file for 10 minutes.
MSG
# the right content type is what makes an iPhone offer to install it as a profile
cd "$SERVE" && timeout 600 python3 -c "
import http.server, socketserver
H = http.server.SimpleHTTPRequestHandler
H.extensions_map['.pem'] = 'application/x-x509-ca-cert'
socketserver.TCPServer.allow_reuse_address = True
socketserver.TCPServer(('0.0.0.0', 8099), H).serve_forever()" || true
