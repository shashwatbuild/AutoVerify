import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Plain-http dev server for local checks (the in-app browser rejects the self-signed https certificate). No camera on phones: use `npm run dev` for that.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5174, proxy: { "/api": { target: process.env.PS03_API ?? "http://127.0.0.1:8000", changeOrigin: false } } },
});
