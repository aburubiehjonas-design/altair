import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Audit 360 chantier 11, tour 78 (C11-122) : huit montants côte à côte se chevauchaient de 4 px sur un écran de 320 px.
it("bilan du mois : les montants du graphique se resserrent sur un petit téléphone", () => {
  const page = readFileSync("src/app/(app)/administratif/objectif/bilan/page.tsx", "utf8");
  const chiffres = page.slice(page.indexOf("function MonthsChart"), page.indexOf("data-months-chart"));
  expect(chiffres).toContain("max-sm:tracking-tighter max-[359px]:text-[0.6875rem]");
});
