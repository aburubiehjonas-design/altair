import { defineConfig } from "vitest/config";
import path from "node:path";

// ALTAÏR PDF (v0.664) : tests des outils sur les vrais moteurs (qpdf, Poppler, Ghostscript, Tesseract). Tâche CI
// « moteur PDF » qui installe ces programmes ; en local : `pnpm test:pdf` (paquets installés par la machine).
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/pdf-engine/**/*.test.ts"],
    fileParallelism: false,
    setupFiles: ["tests/setup-env.ts"],
    testTimeout: 30_000,
  },
});
