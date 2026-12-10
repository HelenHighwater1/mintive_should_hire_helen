import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The browser bundle is built from src/web only. It talks to the server over /api and never
// sees environment variables: Vite exposes only VITE_-prefixed ones, and none exist.
export default defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:8787" } },
});
