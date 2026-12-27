import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { lirePage } from "../lire-page";

const lire = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

it("un long nom de friteuse agrandit son bouton au lieu d'en sortir (appli HACCP, tour 81)", () => {
  const code = lire("huiles/oil-form.tsx");
  const bouton = code.slice(code.indexOf("aria-pressed={fryer === f.id}"), code.indexOf("{f.name}"));
  expect(bouton).toContain("min-h-12");
  expect(bouton).toContain("[overflow-wrap:anywhere]");
  expect(bouton).not.toMatch(/[`" ]h-12/);
});

it("les registres gardent le nombre et ses degrés sur la même ligne", () => {
  expect(lire("historique/page.tsx").match(/insecable\(r\.value/g)).toHaveLength(2);
  expect(lirePage("src/app/(app)/haccp/temperatures/page.tsx")).toContain("insecable(formatRange(");
  expect(lire("pms/page.tsx")).toContain("insecable(c)");
});

it("le suivi dit au téléphone que des jours sont cachés à gauche", () => {
  expect(lire("suivi/page.tsx")).toMatch(/sm:hidden">Glissez le tableau pour voir les 7 jours/);
});
