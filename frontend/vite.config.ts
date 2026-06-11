import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "src/app"),
      "@features": path.resolve(__dirname, "src/features"),
      "@shared": path.resolve(__dirname, "src/shared"),
    },
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8001", ws: true },
      "/auth": { target: "http://127.0.0.1:8001", ws: true },
      "/admin": { target: "http://127.0.0.1:8001", ws: true },
      "/chat": { target: "http://127.0.0.1:8001", ws: true },
      "/sessions": { target: "http://127.0.0.1:8001", ws: true },
      "/audio": { target: "http://127.0.0.1:8001", ws: true },
      "/download": { target: "http://127.0.0.1:8001", ws: true },
      "/health": { target: "http://127.0.0.1:8001", ws: true },
      "/audio-registry": { target: "http://127.0.0.1:8001", ws: true },
      "/tts": { target: "http://127.0.0.1:8001", ws: true },
      "/companion": { target: "http://127.0.0.1:8001", ws: true },
      "/research": { target: "http://127.0.0.1:8001", ws: true },
    },
  },
});
