import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const lire = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

it("un exemple trop long pour sa case finit par « … » (appli HACCP, tour 83)", () => {
  expect(readFileSync("src/app/globals.css", "utf8")).toMatch(/input:placeholder-shown \{ text-overflow: ellipsis; \}/);
});

it("les exemples des petites cases tiennent au téléphone, « sans photo » est centré", () => {
  expect(lire("refroidissement/cooling-forms.tsx")).toContain('placeholder="Ex. bac GN 1/1"');
  expect(lire("equipements/equipment-form.tsx")).toContain('placeholder="Ex. Frigo cuisine 1"');
  expect(lire("tracabilite/photo-picker.tsx")).toMatch(/text-center text-xs leading-tight text-muted">\s*sans photo/);
});
