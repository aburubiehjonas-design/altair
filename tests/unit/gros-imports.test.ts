import { describe, expect, it } from "vitest";
import { invoicesByAmount, matchScore } from "@/lib/bank/rules";
import { cleNom } from "@/lib/format/sans-accent";
import { nameFinder } from "@/lib/services/purchasing/recipe-import";

/** Tirage reproductible : mêmes valeurs à chaque passage. */
function tirage(graine: number) {
  let s = graine;
  return (n: number) => (s = (s * 1103515245 + 12345) % 2147483648) % n;
}

describe("gros fichiers importés (C12-119, C12-120)", () => {
  it("relevé de banque : les factures rangées par montant donnent les mêmes notes que toutes les factures", () => {
    const n = tirage(7);
    const montant = () => `${n(40)}.${String(n(4) * 25).padStart(2, "0")}`;
    const factures = Array.from({ length: 300 }, (_, i) => ({
      id: i,
      totalTtc: n(5) === 0 ? `${montant()}4` : montant(),
      kind: n(6) === 0 ? "credit_note" : "invoice",
      invoiceDate: `2026-11-${String(1 + n(28)).padStart(2, "0")}`,
      dueDate: n(2) ? "2026-12-10" : null,
      supplier: ["Metro France", "Pomona", "Brake"][n(3)]!,
    }));
    const pour = invoicesByAmount(factures);
    let trouvees = 0;
    for (let i = 0; i < 500; i++) {
      const op = {
        amount: `${n(5) ? "-" : ""}${montant()}`,
        bookingDate: `2026-12-${String(1 + n(28)).padStart(2, "0")}`,
        label: ["PRLV METRO FRANCE", "VIR POMONA", "CB DIVERS"][n(3)]!,
      };
      const notes = (l: readonly (typeof factures)[number][]) =>
        l.map((f) => [f.id, matchScore(op, f)]).filter(([, s]) => s! > 0);
      expect(notes(pour(op.amount))).toEqual(notes(factures));
      trouvees += notes(factures).length;
    }
    expect(trouvees).toBeGreaterThan(100);
  });

  it("fiches techniques : la recherche rangée trouve le même nom que la relecture de toute la liste", () => {
    const n = tirage(11);
    const mots = ["tomate", "Tomate", "tomates", "cœur", "de", "bœuf", "crème", "30%", "fraîche"];
    const nom = () => Array.from({ length: 1 + n(3) }, () => mots[n(mots.length)]).join(" ");
    const liste = Array.from({ length: 60 }, () => ({ name: nom() }));
    const relire = (cherche: string, saute?: string) => {
      const c = cleNom(cherche);
      const reste = liste.filter((x) => saute === undefined || cleNom(x.name) !== saute);
      const exacts = reste.filter((x) => cleNom(x.name) === c);
      if (exacts.length) return exacts.length === 1 ? exacts[0] : null;
      const debuts = reste.filter((x) => cleNom(x.name).startsWith(c + " "));
      return debuts.length === 1 ? debuts[0] : null;
    };
    const trouver = nameFinder(liste);
    let trouves = 0;
    for (let i = 0; i < 2000; i++) {
      const cherche = nom(),
        saute = n(3) === 0 ? cleNom(n(2) ? cherche : nom()) : undefined;
      const attendu = relire(cherche, saute);
      expect(trouver(cherche, saute)).toBe(attendu);
      if (attendu) trouves++;
    }
    expect(trouves).toBeGreaterThan(50);
  });
});
