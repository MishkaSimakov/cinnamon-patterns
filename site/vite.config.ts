import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

const engine = fileURLToPath(new URL("../engine/src/core", import.meta.url));

// Served from https://<user>.github.io/cinnamon-patterns/ ; override with SITE_BASE=/ for local
// previews at the root.
export default defineConfig({
  base: process.env.SITE_BASE ?? "/cinnamon-patterns/",
  plugins: [preact()],
  resolve: { alias: { "@engine": engine } },
  worker: { format: "es" },
  server: { fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } },
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
});
