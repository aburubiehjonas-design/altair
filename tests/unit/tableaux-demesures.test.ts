/** Fichiers fabriqués : tableaux démesurés, contrats et factures au contenu répété (audit 360°, chantier 13, tour 75). */
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { readMarkupTable, sansJumeaux, tableFromPdfItems, type ImportedRow } from "@/lib/imports/haccp-history";
import { ruledTables } from "@/lib/pdf-engine/ruled";
import { pageGrid } from "@/lib/pdf-engine/tables";
import { looseTables } from "@/lib/pdf-engine/word-layout";
import { parseFacturXLines } from "@/lib/pennylane/invoice-file";
import { priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import { parseTrame } from "@/lib/team/contract-trames";

const fois = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

describe("Historique HACCP", () => {
  const titres = (n: number) => ["Date", "Température", "Équipement", ...fois(n, () => "Lot")];
  const page = (colonnes: number, lignes: number) => [
    ...titres(colonnes - 3).map((str, i) => ({ str, x: i * 10, y: 100_000 })),
    ...fois(lignes, (i) => ({ str: "01/02/2026", x: 0, y: i * 10 })),
  ];

  it("un PDF de milliers de lignes et de colonnes est gardé tel quel, un registre ordinaire est lu", () => {
    expect(tableFromPdfItems([page(1003, 3000)])).toEqual([]);
    expect(tableFromPdfItems(fois(20, () => page(500, 500)))).toEqual([]);
    expect(tableFromPdfItems([page(40, 100)])[0]!.rows).toHaveLength(101);
  });

  it("un faux Excel aux cases vides sans fin est refusé, les cases sautées d'un fichier ordinaire restent", () => {
    const classeur = (lignes: string) => `<Workbook><Worksheet ss:Name="a">${lignes}</Worksheet></Workbook>`;
    const saut = '<Row><Cell ss:Index="200"><Data>x</Data></Cell></Row>';
    expect(() => readMarkupTable(classeur(saut.repeat(5001)))).toThrow("trop de cases");
    expect(() => readMarkupTable("<tr>" + "<td>".repeat(1_000_001))).toThrow("trop de cases");
    expect(readMarkupTable(classeur(saut))[0]!.rows[0]).toHaveLength(200);
  });

  it("des milliers de lignes au même instant : le même nom exact est reconnu, une fois par ligne", () => {
    const ligne = (item: string) =>
      ({ kind: "temperatures", day: "2026-01-01", time: null, item }) as unknown as ImportedRow;
    const ici = [ligne("Frigo"), ligne("Frigo"), ...fois(3000, (i) => ligne(`b${i}`))];
    const ailleurs = ["Frigo", ...fois(2000, (i) => `a${i}`)].map((item) => ({ ...ligne(item), time: "" }));
    const nouvelles = sansJumeaux(ici, ailleurs);
    expect(nouvelles.size).toBe(3001);
    expect([...nouvelles].filter((r) => r.item === "Frigo")).toHaveLength(1);
  });
});

describe("Tableaux d'un PDF", () => {
  const mot = (text: string, x: number, y: number) => ({ text, x0: x, x1: x + 4, y0: y, y1: y + 8 });
  const croix = (n: number) => [
    ...fois(n, (i) => mot("1,00", i * 30, 0)),
    ...fois(n, (i) => mot("2,00", 0, 12 + i * 12)),
  ];

  it("une page de milliers de lignes et de colonnes reste une ligne de texte par ligne, sans mot perdu", () => {
    const { grid } = pageGrid(croix(2000));
    expect(grid).toHaveLength(2001);
    expect(grid[0]).toHaveLength(1);
    expect(grid[0]![0]!.split(" ")).toHaveLength(2000);
  });

  it("une grande grille ordinaire garde ses colonnes", () => {
    const { grid } = pageGrid(fois(100, (l) => fois(60, (c) => mot(`${l}`, c * 30, l * 12))).flat());
    expect(grid).toHaveLength(100);
    expect(grid.every((l) => l.length === 60)).toBe(true);
  });

  it("une case hors de toute colonne va dans la plus proche", () => {
    const lignes = fois(6, (l) => [mot("a", 0, l * 12), mot("b", 100, l * 12), mot("c", 200, l * 12)]).flat();
    const vide = { text: "x", x0: 120, x1: 120, y0: 72, y1: 80 };
    expect(pageGrid([...lignes, vide]).grid.at(-1)).toEqual(["", "x"]);
  });

  it("sans trait ou avec : un tableau démesuré n'en est pas un", () => {
    const page = fois(400, (l) => fois(300, (c) => mot("1", c * 30, l * 12))).flat();
    expect(looseTables(page, 9000)).toEqual([]);
    const traits = (n: number) => fois(n, (i) => ({ at: i * 20, from: 0, to: n * 20 }));
    const mots = fois(20, (i) => mot("1", 5 + i * 20, 5 + i * 20));
    expect(ruledTables(mots, { across: traits(300), down: traits(300) })).toEqual([]);
    expect(ruledTables(mots, { across: traits(30), down: traits(30) })).toHaveLength(1);
  });
});

describe("Contrats et factures", () => {
  it("un Word aux paragraphes sans fin est refusé, en-têtes compris", () => {
    const word = (parts: Record<string, string>) =>
      zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [`word/${k}.xml`, strToU8(v)])));
    const trop = "<w:p></w:p>".repeat(30_001);
    expect(() => parseTrame(word({ document: trop }))).toThrow("trop chargé");
    expect(() => parseTrame(word({ document: "<w:p></w:p>", header1: trop }))).toThrow("trop chargé");
    expect(() => parseTrame(word({ document: "<w:p></w:p>".repeat(5000) }))).toThrow("Poste introuvable");
  });

  it("une facture électronique de milliers de lignes n'est pas lue à moitié", () => {
    const l = "IncludedSupplyChainTradeLineItem";
    const ligne = `<${l}><SpecifiedTradeProduct><Name>Tomates</Name></SpecifiedTradeProduct></${l}>`;
    const facture = (n: number) => parseFacturXLines(`<CrossIndustryInvoice>${ligne.repeat(n)}</CrossIndustryInvoice>`);
    expect(facture(5001)).toBeNull();
    expect(facture(1000)!.lines).toHaveLength(1000);
  });

  it("une quantité ou un prix que la base ne peut pas garder est écarté", () => {
    const kg = { unit: "kg", packSize: null };
    const prix = (quantity: string | null, unitPriceHt: string | null, lineHt: string | null) =>
      priceInStockUnit({ label: "Tomates", unit: "kg", quantity, unitPriceHt, lineHt }, kg);
    expect(prix("1000000000000000", null, "1").quantity).toBeNull();
    expect(prix("0.0001", null, "9999999999").quantity).toBeNull();
    expect(prix(null, "10000000000000", null).quantity).toBeNull();
    expect(prix("2", null, "9")).toEqual({ quantity: "2", unitPriceHt: "4.5" });
  });
});
