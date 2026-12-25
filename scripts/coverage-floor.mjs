/**
 * Plancher de couverture des tests (lot 6 de l'audit du code, v0.488) : lit le résumé produit par
 * `vitest --coverage` (coverage/coverage-summary.json), l'écrit dans la page du run de la CI et échoue si une mesure
 * passe sous son plancher. Les planchers suivent la couverture réelle, un point en dessous : on les relève quand
 * elle monte, jamais on ne les baisse pour faire passer une PR.
 * Usage : node scripts/coverage-floor.mjs [coverage/coverage-summary.json]
 */
import { appendFileSync, readFileSync } from "node:fs";

/** Mesuré le 24/12/2026 (tests unitaires + intégration) : 65,8 / 65,0 / 60,7 / 53,9 %. */
export const FLOORS = { lines: 64, statements: 64, functions: 59, branches: 52 };
const LABELS = { lines: "Lignes", statements: "Instructions", functions: "Fonctions", branches: "Branches" };

const file = process.argv[2] ?? "coverage/coverage-summary.json";
const total = JSON.parse(readFileSync(file, "utf8")).total;
const rows = Object.entries(FLOORS).map(([k, floor]) => ({
  k,
  pct: total[k].pct,
  covered: total[k].covered,
  all: total[k].total,
  floor,
  ok: total[k].pct >= floor,
}));

for (const r of rows)
  console.log(`${r.ok ? "✓" : "✗"} ${LABELS[r.k]} : ${r.pct} % (${r.covered}/${r.all}), plancher ${r.floor} %`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "### Couverture des tests",
      "",
      "| | Mesure | Couverture | Plancher |",
      "|---|---|---|---|",
      ...rows.map(
        (r) => `| ${r.ok ? "✓" : "✗"} | ${LABELS[r.k]} | ${r.pct} % (${r.covered}/${r.all}) | ${r.floor} % |`,
      ),
      "",
    ].join("\n"),
  );
}
if (rows.some((r) => !r.ok)) {
  console.error("Couverture sous le plancher : ajoutez des tests pour le code nouveau.");
  process.exit(1);
}
