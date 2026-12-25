import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Compte du Club non relié : la page Groupes affichait « 0 groupe » et « 0,00 € » (audit 360°, chantier 11, lot 25). */
it("Groupes : « Donnée manquante » tant que le compte du Club n'est pas relié", () => {
  const page = readFileSync("src/app/(app)/groupes/page.tsx", "utf8");
  expect(page).toContain("const inconnu = !conn.connected && !list.items.length;");
  for (const n of ["groups", "pax", "toValidate"]) expect(page).toContain(`{inconnu ? INCONNU : list.stats.${n}}`);
});
