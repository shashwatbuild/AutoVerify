import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";

// `npm run dev` serves HTTPS so a phone on the same Wi-Fi can open the camera (getUserMedia needs a secure context).
// If infra/make_trusted_cert.sh has been run, its certificate is used and a phone that trusted it once sees no warning.
// Otherwise a self-signed one is made (the phone warns). The API is proxied so there is one origin.
const tlsDir = path.resolve(__dirname, "../../services/inspection/var/mkcert");
const trusted = fs.existsSync(path.join(tlsDir, "cert.pem")) && fs.existsSync(path.join(tlsDir, "key.pem"));

export default defineConfig({
  plugins: [react(), ...(trusted ? [] : [basicSsl()])],
  server: {
    host: true,
    port: 5173,
    https: trusted ? { cert: fs.readFileSync(path.join(tlsDir, "cert.pem")), key: fs.readFileSync(path.join(tlsDir, "key.pem")) } : undefined,
    proxy: { "/api": { target: process.env.PS03_API ?? "http://127.0.0.1:8000", changeOrigin: false } },
  },
});
