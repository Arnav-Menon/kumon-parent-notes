import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served from https://<user>.github.io/kumon-parent-notes/ on GitHub Pages.
export default defineConfig({
  base: process.env.VITE_BASE ?? "/kumon-parent-notes/",
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) ?? "dev") },
  server: { port: 5173, strictPort: true },
});
