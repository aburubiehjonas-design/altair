import { describe, expect, it } from "vitest";
import { lotPattern, lotsSaisis, lotsIn, normalizeLot, sameLotKey } from "@/lib/haccp/lot-number";
import { matchRecall, parseRecall, recalledLotsSince } from "@/lib/haccp/recalls";

const fiche = (lot: string) =>
  parseRecall({
    id: 1,
    categorie_produit: "alimentation",
    date_publication: "2026-12-20T10:00:00+00:00",
    libelle: "Terrine fictive",
    identification_produits: [["3250391631513", lot, "date limite de consommation", "2026-12-30", ""].join("$")],
  })!;

describe("n° de lot écrits de plusieurs façons (C01-215, C01-218)", () => {
  it("un champ qui porte plusieurs lots les donne tous, un lot avec un espace reste entier", () => {
    expect(lotsIn("L2345 L2346")).toEqual(["L2345L2346", "L2345", "L2346"]);
    expect(lotsIn("L2345/L2346")).toEqual(["L2345L2346", "L2345", "L2346"]);
    expect(lotsIn("6 3130348")).toEqual(["63130348"]);
    expect(lotsIn("28/11/2026")).toEqual(["28112026"]);
    expect(lotsIn("L2345 2026")).toEqual(["L23452026"]);
    expect(lotsIn("ab")).toEqual([]);
  });
  it("« Lot », « N° » et « L » ne comptent pas, un numéro trop court garde son préfixe", () => {
    for (const v of ["Lot 12345", "N° 12345", "L-12345", "LOT L12345", "12345"])
      expect(sameLotKey(normalizeLot(v)!)).toBe("12345");
    // CA01-09 : un lot qui commence par une lettre, et « N° de lot » en entier.
    for (const v of ["Lot A4512", "LOT: A-4512", "lot n° A4512", "N° de lot A4512", "Numéro de lot A4512", "A4512"])
      expect(sameLotKey(normalizeLot(v)!)).toBe("A4512");
    expect(sameLotKey(normalizeLot("N° de lot 4512")!)).toBe("4512");
    // C01-226 : étiquette étrangère, lot nommé par sa date.
    for (const v of ["Batch 4512", "BATCH N° 4512"]) expect(sameLotKey(normalizeLot(v)!)).toBe("4512");
    expect(sameLotKey(normalizeLot("Lot du 12/03/2026")!)).toBe("12032026");
    expect(sameLotKey("LOTDUR45")).toBe("DUR45");
    expect(sameLotKey("L24")).toBe("L24");
    expect(sameLotKey("LOTUS1")).toBe("LOTUS1");
    expect(sameLotKey("NA1234")).toBe("NA1234");
  });
  it("un rappel qui cite plusieurs lots reconnaît chacun d'eux, avec ou sans « L »", () => {
    const r = fiche("L23451 L23462");
    for (const lot of ["L23462", "Lot 23451", "23462"])
      expect(matchRecall(r, [{ kind: "reception", id: "1", name: "Terrine", lot }])?.strength).toBe("probable");
    expect(matchRecall(r, [{ kind: "reception", id: "1", name: "Terrine", lot: "23463" }])).toBeNull();
    const at = new Date("2026-12-24T10:00:00Z");
    const later = [{ kind: "reception" as const, id: "1", name: "Terrine", lot: "23451 / 99999", at }];
    expect(recalledLotsSince(r, later, new Date("2026-12-23T10:00:00Z"))).toHaveLength(1);
    expect(recalledLotsSince(r, later, at)).toHaveLength(0);
  });
  it("recherche : le lot tel quel n'importe où, son numéro seul au début", () => {
    const re = new RegExp(lotPattern("L-4512")!);
    expect(["L4512", "4512", "LOT4512", "AL4512B"].every((v) => re.test(v))).toBe(true);
    expect(["84512", "L4513"].some((v) => re.test(v))).toBe(false);
    const lettre = new RegExp(lotPattern("N° de lot A4512")!);
    expect(["A4512", "LOTA4512", "NDELOTA4512", "LOTNA4512", "NUMRODELOTA4512"].every((v) => lettre.test(v))).toBe(
      true,
    );
    expect(["B4512", "XA4512", "4512"].some((v) => lettre.test(v))).toBe(false);
    const jour = new RegExp(lotPattern("12/03/2026")!);
    expect(["12032026", "LOTDU12032026", "BATCH12032026"].every((v) => jour.test(v))).toBe(true);
    expect(jour.test("13032026")).toBe(false);
    // C01-230 : plusieurs lots tapés d'un coup.
    const deux = new RegExp(lotPattern("L2345, L2346 et L-2350")!);
    expect(["L2345", "2346", "LOT2350"].every((v) => deux.test(v))).toBe(true);
    expect(["L2347", "92345"].some((v) => deux.test(v))).toBe(false);
    expect(lotPattern("Crème fraîche")).toBeNull();
    expect(lotPattern("L-1")).toBeNull();
  });
  it("C13-216 : une saisie démesurée ne bloque pas la recherche", () => {
    const debut = performance.now();
    expect(lotPattern(`L4512 et${"\t ".repeat(200_000)}L4513`)).toContain("L4512");
    expect(lotsSaisis(`L4512${"\t ".repeat(200_000)}et L4513`)).toEqual(["L4512ETL4513", "L4512", "L4513"]);
    expect(lotPattern("L4512 ".repeat(100_000))!.length).toBeLessThan(100_000);
    expect(performance.now() - debut).toBeLessThan(2000);
  });
});
