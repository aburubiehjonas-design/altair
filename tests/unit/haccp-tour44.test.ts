/** Tour 44 : textes lisibles à l'ordinateur (C01-278), refroidissement saisi d'un coup (C01-279), registre au téléphone (C01-280). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyseCooling, tropRapide, type CurvePoint } from "@/lib/haccp/cooling";
import { dangerExitText } from "@/lib/haccp/cooling-text";

const read = (p: string) => readFileSync(p, "utf8");

describe("C01-278 : le zoom de l'ordinateur ne ramène pas un texte sous 12 px", () => {
  const css = read("src/app/(app)/haccp/haccp.css");
  it("les règles qui touchent l'ordinateur suivent --text-xs, compensé du zoom", () => {
    expect(css).toMatch(/table\[data-serre\] :is\(th, td\) \{[^}]*font-size: var\(--text-xs\)/);
    expect(css).toMatch(
      /data-cartes="tablette"\] tbody > tr > td\[data-label\]::before \{[^}]*font-size: var\(--text-xs\)/,
    );
    const cartes = read("src/app/globals.css").split("@utility table-cartes")[1]!.split("@utility")[0]!;
    expect(cartes).toMatch(/\[data-label\]::before \{[^}]*font-size: var\(--text-xs\)/);
  });
  it("le plan de maîtrise sanitaire est mesuré à chaque PR, pas seulement la nuit", () => {
    expect(read("tests/e2e/a11y.mjs")).toContain('"/haccp/pms"');
  });
});

describe("C01-279 : départ et fin saisis presque en même temps", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, s));
  const courbe = (depart: string, secondes: number): CurvePoint[] => [
    { at: at(0), temp: depart, kind: "debut" },
    { at: at(secondes), temp: "4.0", kind: "fin" },
  ];
  it("la durée est signalée, la conformité calculée ne change pas", () => {
    const a = analyseCooling(courbe("70.0", 20), { finished: true });
    expect(a.conform).toBe(true);
    expect(a.remarks.join()).toContain("durée à vérifier");
  });
  it("rien n'est signalé pour des légumes blanchis puis glacés (3 min), un départ tiède ou une durée inconnue", () => {
    expect(analyseCooling(courbe("85.0", 180), { finished: true }).remarks).toEqual([]);
    expect(tropRapide("12.0", 0)).toBe(false);
    expect(tropRapide("70.0", null)).toBe(false);
    expect(tropRapide(undefined, 0)).toBe(false);
  });
  it("le registre, le dossier et la fiche le disent", () => {
    const row = {
      coolingMethod: null,
      coolingMethodName: null,
      quantityKg: null,
      container: null,
      targetTemp: "10.0",
      maxMinutes: 120,
      dangerMinutes: 0,
      dangerExitAt: at(20),
      status: "termine",
      endAt: at(20),
      startTemp: "70.0",
      endTemp: "4.0",
    };
    expect(dangerExitText(row)).toMatch(/^sous 10 °C en 0 min .*, durée à vérifier$/);
    expect(dangerExitText({ ...row, dangerMinutes: 60 })).not.toContain("vérifier");
  });
});

it("C01-280 : le registre des refroidissements se lit à la suite au téléphone", () => {
  const page = read("src/app/(app)/haccp/refroidissement/registre.tsx");
  expect(page).toMatch(/data-label="Produit, méthode" data-suite/);
  expect(page).toMatch(/data-label="Conformité" data-etat/);
});
