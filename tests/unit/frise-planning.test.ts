import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bornesFrise, decalagePermis } from "@/lib/team/frise";

/** C11-188 : une barre glissée après minuit repartait au petit matin du même jour, 24 heures trop tôt. */
describe("frise du jour du planning", () => {
  it("s'élargit pour un shift qui commence avant 6 h ou finit après 2 h", () => {
    expect(bornesFrise([])).toEqual({ from: 360, to: 1560 });
    expect(bornesFrise([{ start: 600, end: 900 }])).toEqual({ from: 360, to: 1560 });
    expect(bornesFrise([{ start: 285, end: 780 }])).toEqual({ from: 240, to: 1560 });
    expect(bornesFrise([{ start: 1320, end: 1830 }])).toEqual({ from: 360, to: 1920 });
  });
  it("le début ne passe jamais minuit, ni dans un sens ni dans l'autre", () => {
    const soir = { start: 1080, end: 1500 };
    expect(decalagePermis("move", 60, soir)).toEqual({ s: 60, e: 60 });
    expect(decalagePermis("move", 600, soir)).toEqual({ s: 345, e: 345 });
    expect(decalagePermis("move", -2000, soir)).toEqual({ s: -1080, e: -1080 });
    expect(decalagePermis("start", 600, soir)).toEqual({ s: 345, e: 0 });
  });
  it("garde au moins 15 minutes et moins de 24 heures", () => {
    const midi = { start: 600, end: 900 };
    expect(decalagePermis("start", 600, midi)).toEqual({ s: 285, e: 0 });
    expect(decalagePermis("end", -600, midi)).toEqual({ s: 0, e: -285 });
    expect(decalagePermis("end", 3000, midi)).toEqual({ s: 0, e: 1125 });
  });
  it("chaque geste passe par la mémoire de « Annuler » et par ces limites (C11-189)", () => {
    const lire = (f: string) => readFileSync(`src/app/(app)/planning/${f}`, "utf8");
    expect(lire("dnd.tsx")).toContain("useRun()");
    for (const f of ["dnd.tsx", "grille/shift.tsx"]) expect(lire(f), f).toContain("decalagePermis(d.");
  });
});
