import { defineConfig } from "vite";
import { resolve } from "node:path";

// Three entry points — the landing page (index.html), the game SPA (play.html) and the
// admin site (admin.html) — all built into ../web/dist, which the Go binary serves on one port.
// In dev, /api and /content are proxied to the Go server so it's the single origin.
export default defineConfig({
  root: ".",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        play: resolve(__dirname, "play.html"),
        admin: resolve(__dirname, "admin.html"),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8080", changeOrigin: true },
      "/content": { target: "http://localhost:8080", changeOrigin: true },
    },
  },
});
