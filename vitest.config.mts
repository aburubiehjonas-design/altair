import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.{ts,tsx}", "tests/integration/**/*.test.{ts,tsx}"],
    fileParallelism: false,
    setupFiles: ["tests/setup-env.ts", "tests/setup-sql.ts"],
    // `pnpm test:touche` (--changed) : relancer tout seulement si la config des tests change, pas à chaque numéro de
    // version dans package.json (défaut de Vitest), sinon chaque lot relancerait toute la suite en local.
    forceRerunTriggers: ["**/vitest.config.mts", "**/tests/setup-env.ts", "**/tests/setup-sql.ts"],
    // La première remise à zéro d'un fichier peut rejouer toutes les migrations (empreinte changée) : plus de 10 s sur un runner chargé.
    hookTimeout: 60_000,
    // Couverture (lot 6 de l'audit du code, v0.488) : `pnpm test:coverage`, ou par morceaux en CI puis fusionnée.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.d.ts"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      reportOnFailure: true,
    },
  },
});
