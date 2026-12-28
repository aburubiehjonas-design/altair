/** Audit 360°, chantier 19, tour 157 : questions d'argent au passage de l'année (C19-416 à C19-419). */
import { describe, expect, it } from "vitest";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { lirePeriode } from "@/lib/ialtair/periode";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";

describe("« … de l'an dernier » garde son sujet (C19-416)", () => {
  it.each([
    ["Charges", "charges"],
    ["Mes charges", "charges"],
    ["Achats", "achats"],
    ["Salaires", "personnel"],
    ["Loyer", "charges"],
    ["Électricité", "charges"],
    ["Bénéfice", "resultat"],
    ["Marge", "marge"],
    ["TVA", "tva"],
    ["Couverts", "couverts"],
    ["Trésorerie", "tresorerie"],
    ["CA", "ca"],
    ["Mes ventes", "ca"],
  ])("%s", (mot, sujet) => {
    for (const fin of ["de l'an dernier", "de l'année dernière", "de l'an dernier par rapport à l'année d'avant"])
      expect(lireQuestion(`${mot} ${fin}`).intentions[0]).toBe(sujet);
  });
  it("les commissions", () => {
    expect(relireRaccourci(normaliser("Commissions de l'an dernier"))).toBe("charges de commissions de l an dernier");
  });
});

describe("« Le dernier trimestre » est celui qui est fini (C19-417)", () => {
  it.each([
    ["CA du dernier trimestre", "2027-01-04", "2026-10-01"],
    ["CA du dernier trimestre", "2026-12-24", "2026-07-01"],
    ["CA du trimestre dernier", "2026-12-24", "2026-07-01"],
    ["CA du dernier trimestre 2025", "2026-12-24", "2025-10-01"],
    ["CA du dernier trimestre de l'année", "2026-12-24", "2026-10-01"],
    ["CA du dernier trimestre de l'an dernier", "2026-12-24", "2025-10-01"],
    ["CA de ce trimestre", "2026-12-24", "2026-10-01"],
  ])("%s, le %s", (q, jour, debut) => {
    expect(lirePeriode(normaliser(q), jour)?.period.from).toBe(debut);
  });
});
