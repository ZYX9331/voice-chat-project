import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { API_PROXY_PREFIXES } from "./src/shared/apiProxyPrefixes";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  if (mode === "production" && env.VITE_FRONTEND_ONLY === "true") {
    throw new Error("VITE_FRONTEND_ONLY is only allowed in local development.");
  }

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@app": path.resolve(__dirname, "src/app"),
        "@features": path.resolve(__dirname, "src/features"),
        "@shared": path.resolve(__dirname, "src/shared"),
      },
    },
    server: {
      proxy: Object.fromEntries(
        API_PROXY_PREFIXES.map((prefix) => [
          `/${prefix}`,
          { target: "http://127.0.0.1:8001", ws: true },
        ])
      ),
    },
  };
});
