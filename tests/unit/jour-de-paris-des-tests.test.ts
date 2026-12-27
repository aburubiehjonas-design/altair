import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Entre minuit et une heure à Paris (deux heures l'été), le jour UTC est encore celui de la veille : un essai qui le prend pour
 * « aujourd'hui » échouait chaque nuit à cette heure-là, et bloquait la mise en ligne (C12-164).
 */
it("les essais prennent le jour de Paris, pas le jour UTC", () => {
  const jourUtc = "new Date().toISOString()" + ".slice(0, 10)";
  const fautifs = ["tests/unit", "tests/integration"].flatMap((dossier) =>
    readdirSync(dossier, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && readFileSync(`${dossier}/${f}`, "utf8").includes(jourUtc))
      .map((f) => `${dossier}/${f}`),
  );
  expect(fautifs).toEqual([]);
});
