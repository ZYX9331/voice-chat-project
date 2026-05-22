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
      "/api": "http://127.0.0.1:8001",
      "/auth": "http://127.0.0.1:8001",
      "/admin": "http://127.0.0.1:8001",
      "/chat": "http://127.0.0.1:8001",
      "/sessions": "http://127.0.0.1:8001",
      "/audio": "http://127.0.0.1:8001",
      "/download": "http://127.0.0.1:8001",
      "/health": "http://127.0.0.1:8001",
      "/audio-registry": "http://127.0.0.1:8001",
      "/tts": "http://127.0.0.1:8001",
      "/companion": "http://127.0.0.1:8001",
      "/research": "http://127.0.0.1:8001",
    },
  },
});
