import { describe, expect, it } from "vitest";
import { sheetFooter } from "@/lib/administratif/job-sheets";
import { horsHcr } from "@/lib/structure/identifiers";

// Audit 360° C07-107 : la convention réglée dans la fiche du restaurant doit compter. Données fictives.
describe("Convention du restaurant autre que HCR", () => {
  it.each([
    ["1501", true],
    ["0843", true],
    ["1979", false],
    [" 1979 ", false],
    ["15", false],
    ["", false],
    [null, false],
  ])("IDCC %s : signalée = %s", (idcc, attendu) => expect(horsHcr(idcc)).toBe(attendu));

  it("la fiche de poste cite la convention réglée, HCR sinon", () => {
    expect(sheetFooter("1501")).toMatch(/^Convention collective Restauration rapide \(IDCC 1501\)\. /);
    expect(sheetFooter("0843")).toMatch(/^Convention collective IDCC 0843\. /);
    expect(sheetFooter("1979")).toMatch(/^Convention collective HCR \(IDCC 1979\)\. /);
    // Pas renseignée : la fiche ne nomme aucune convention, comme l'affiche qui la dit « À compléter » (C05-114).
    for (const x of [null, "", "12"]) expect(sheetFooter(x)).toMatch(/^Document remis au salarié/);
  });
});
