/** Tour 45 : longs registres des prestataires repliés (C01-282), fiche de livraison sans case vide au téléphone (C01-283). */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (p: string) => readFileSync(`src/app/(app)/haccp/${p}/page.tsx`, "utf8");

it.each(["laboratoire", "nuisibles"])(
  "C01-282 : %s montre dix passages, puis un bouton, sur tous les écrans",
  (page) => {
    expect(read(page)).toMatch(
      /<PhoneMore count=\{o\.visits\.length\} step=\{10\} partout(?: ouvert=\{vise >= 10\})?>\s*<ul/,
    );
  },
);

it("C08-212 : venu de l'accueil pour noter un résultat, le passage visé est montré même au-delà du dixième", () => {
  const src = read("laboratoire");
  expect(src).toContain("ouvert={vise >= 10}");
  expect(src).toContain("<details open={v.id === sp.resultat || undefined}>");
});

it("C01-283 : DLC et lot non notés ne prennent pas une ligne au téléphone", () => {
  const src = read("receptions/[id]");
  expect(src).toMatch(/data-label="DLC" data-vide=\{l\.dlc \? undefined : ""\}/);
  expect(src).toMatch(/data-label="Lot" data-vide=\{l\.lotNumber \? undefined : ""\}/);
});
