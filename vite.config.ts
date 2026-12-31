import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const WORKER = "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  // `npm run dev:web` : rechargement instantané de l'interface, l'API restant servie par `npm run dev`.
  server: { proxy: { "/api": { target: WORKER, changeOrigin: true, headers: { origin: WORKER } } } },
});
