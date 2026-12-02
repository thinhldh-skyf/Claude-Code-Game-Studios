import { defineConfig } from "vite";
import { resolve } from "node:path";

// Two entry points — the landing page (index.html) and the game SPA (play.html) —
// both built into ../web/dist, which the Go binary serves on one port.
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
