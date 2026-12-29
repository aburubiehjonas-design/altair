import { describe, expect, it } from "vitest";
import {
  croisementDe,
  keywords,
  matchRecall,
  memeProduit,
  normalizeGtin,
  recalledLotsNotCited,
  type RecallProduct,
} from "@/lib/haccp/recalls";
import { lotsIn, sameLotKey } from "@/lib/haccp/lot-number";

/** Tirage répétable, sans dépendre du hasard du jour. */
function tirage(graine: number) {
  let s = graine;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}
const MARQUES = ["Ferme Fictive", "Les Prés Fictifs", "Océan Fictif", "FICTIVE", "", null];
const NOMS = ["Œufs frais plein air", "Saumon fumé", "Terrine de campagne", "Beurre doux", "Fromage frais de chèvre"];
const LOTS = ["Lot 12345", "L-12345", "12345", "A4512", "N° de lot A4512", "L2345 L2346", "12/03/2026", "ab", "", null];
const CODES = ["3017620422003", "13017620422000", "93760001234568", "4335619209497", "12", null];

/** Un même produit peut-il être concerné ? Règle écrite à part, sans rangement ni mémoire. */
const partage = (r: { gtins: string[]; lots: string[]; brand: string | null }, p: RecallProduct) => {
  const g = normalizeGtin(p.barcode),
    lots = new Set(r.lots.map(sameLotKey)),
    marque = keywords(r.brand);
  return (
    (!!g && r.gtins.some((x) => memeProduit(x) === memeProduit(g))) ||
    lotsIn(p.lot).some((l) => lots.has(sameLotKey(l))) ||
    (p.kind === "etiquette" && [...keywords(p.brand)].some((w) => marque.has(w)))
  );
};

describe("croisement des rappels de produits (C10-168)", () => {
  it("même réponse que la fiche comparée à tous les produits, sur 3 000 fiches tirées au sort", () => {
    const de = tirage(168);
    const un = <T>(l: readonly T[]) => l[de(l.length)]!;
    let trouves = 0;
    for (let essai = 0; essai < 60; essai++) {
      const produits = Array.from({ length: de(40) }, (_, i): RecallProduct => ({
        kind: un(["produit", "etiquette", "lot_stock", "reception"] as const),
        // Deux lignes du même produit, comme deux photos de la même étiquette.
        id: String(i % 30),
        name: un(NOMS),
        brand: un(MARQUES),
        barcode: un(CODES),
        lot: un(LOTS),
      }));
      const croisement = croisementDe(produits);
      for (let k = 0; k < 50; k++) {
        const fiche = {
          gtins: [un(CODES), un(CODES)].slice(de(3)).flatMap((c) => normalizeGtin(c) ?? []),
          lots: [un(LOTS), un(LOTS)].slice(de(3)).flatMap(lotsIn),
          brand: un(MARQUES),
          label: un(NOMS),
          references: de(2) ? un(NOMS) : null,
        };
        const attendu = matchRecall(
          fiche,
          // Copies neuves : rien de ce que le croisement a préparé n'est repris.
          produits.map((p) => ({ ...p })),
        );
        expect(croisement(fiche)).toEqual(attendu);
        if (attendu) trouves++;
        for (const p of attendu?.products ?? []) expect(partage(fiche, p)).toBe(true);
      }
    }
    expect(trouves).toBeGreaterThan(500);
  });

  it("un lot rappelé jamais cité ressort, même quand un autre produit sans rapport est cité", () => {
    const p = (id: string, lot: string): RecallProduct => ({ kind: "etiquette", id, name: "Terrine", lot });
    const produits = [p("1", "A4512"), p("2", "B7788"), p("3", "C9900")];
    const textes = ["Terrine, lot A4512 : lot A4512 identique. Terrine, lot C9900."];
    expect(recalledLotsNotCited({ lots: ["A4512", "B7788"] }, produits, textes).map((x) => x.id)).toEqual(["2"]);
  });

  it("chaque produit est lu une seule fois, quel que soit le nombre de fiches", () => {
    let lectures = 0;
    const produits = Array.from({ length: 50 }, (_, i): RecallProduct => ({
      kind: "etiquette",
      id: String(i),
      name: "Terrine",
      brand: "Ferme Fictive",
      get lot() {
        lectures++;
        return `B${1000 + i}`;
      },
    }));
    const croisement = croisementDe(produits);
    for (let k = 0; k < 500; k++)
      croisement({ gtins: [], lots: [`Z${k + 1000}`], brand: "Autre", label: "Beurre", references: null });
    expect(lectures).toBe(50);
  });
});
