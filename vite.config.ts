import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri necesita un puerto fijo: si cambia, la ventana apunta a un sitio muerto.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome110",
    minify: "esbuild",
    sourcemap: false,
  },
});
