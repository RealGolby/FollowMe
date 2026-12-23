import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(rootDir, "src") } },
  clearScreen: false,
  // The Dev Hub uses 1420, so both can run at the same time.
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  test: { environment: "node" },
});
