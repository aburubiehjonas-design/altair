/** Tour 37 : sur tablette, « Heures et jours » et « Tablettes et téléphones » occupent toute la largeur (C01-266). */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

it("aucune largeur maximale sous 1024 px sur les deux pages", () => {
  const heures = read("src/app/(app)/haccp/heures/page.tsx");
  expect(heures).toContain('className="colonnes-heures space-y-5"');
  expect(heures).not.toMatch(/sm:max-w-xs/);
  expect(read("src/app/(app)/tablettes/devices-panel.tsx")).not.toMatch(/"max-w-xl"/);
});

it("C01-267 : la décision est dite une seule fois, dans l'en-tête de la fiche de réception", () => {
  const fiche = read("src/app/(app)/haccp/receptions/[id]/page.tsx");
  // Le message affiché juste après l'enregistrement la répète, une seule fois et volontairement (v0.3022.0).
  expect(fiche.match(/[^$]\{decisionLabel\(c\.decision\)/g)).toHaveLength(1);
  expect(fiche.indexOf("decisionLabel(c.decision)")).toBeLessThan(fiche.indexOf("actions={"));
});

it("C01-268 : les cartes de « Tout le HACCP » d'une même ligne ont la même hauteur", () => {
  expect(read("src/app/(app)/haccp/registres/hub.tsx")).toContain("flex h-full min-h-14");
});
