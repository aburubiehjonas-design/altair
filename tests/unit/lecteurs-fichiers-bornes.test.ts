import { describe, expect, it } from "vitest";
import { parseCsvStatement } from "@/lib/bank/statement";
import { sheetLines, parseClubSheet } from "@/lib/groups/club-pdf";
import { tableFromPdfItems } from "@/lib/imports/haccp-history";
import { MAX_CSV_ROWS, readTable } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";
import { parseDeliveryNoteText, parseProductLine } from "@/lib/ocr/delivery-note-text";
import { linesFromText } from "@/lib/pennylane/invoice-file";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";

/** Audit cyber du 24/12/2026, tour 26 (C13-088 à C13-091) : lecteurs de documents, travail borné quel que soit le texte. */

const HEAVY = 60_000;
/** Temps large pour la CI. */
const quick = <T>(run: () => T): T => {
  const t = Date.now();
  const r = run();
  expect(Date.now() - t).toBeLessThan(10_000);
  return r;
};
const bytes = (s: string) => new TextEncoder().encode(s);
const rows = (n: number, row: (i: number) => string) => Array.from({ length: n }, (_, i) => row(i)).join("\n");

describe("facture ou bon de livraison (C13-088)", () => {
  const good = "Tomate grappe   5 kg   3,20   16,00";
  it(
    "une ligne sans fin n'est pas une ligne de produit, les vraies lignes restent lues",
    () => {
      const endless = `Farine ${"3 € ".repeat(5000)}`;
      expect(quick(() => parseProductLine(endless))).toBeNull();
      const r = quick(() => linesFromText(`${endless}\n${good}`));
      expect(r.lines).toMatchObject([{ quantity: "5", unitPriceHt: "3.2", lineHt: "16" }]);
    },
    HEAVY,
  );

  it(
    "des milliers de lignes pleines de nombres : les essais s'arrêtent pour tout le document",
    () => {
      const line = `Farine ${"7 € ".repeat(200)}`;
      quick(() => parseDeliveryNoteText(`${good}\n${`${line}\n`.repeat(2000)}`));
    },
    HEAVY,
  );
});

describe("mercuriale en photo ou en PDF (C13-169)", () => {
  const good = "Tomate grappe   5 kg   3,20   16,00";
  it.each(["1 ", "1/2 ", "sac 5 kg ", "1,00 1 5% 7 "])(
    "des lignes pleines de « %s » : les essais sont comptés pour tout le document",
    (piece) => {
      const line = `Farine ${piece.repeat(Math.ceil(900 / piece.length))} 12,50`;
      const { rows } = quick(() => priceRowsFromText(`${good}\n${`${line}\n`.repeat(1000)}`));
      expect(rows[0]).toMatchObject({ name: "Tomate grappe", price: "16.00" });
    },
    HEAVY,
  );

  it("une vraie mercuriale de 5 000 lignes est lue jusqu'au bout", () => {
    const { rows } = quick(() => priceRowsFromText(`${good}\n`.repeat(5000)));
    expect(rows).toHaveLength(5000);
    expect(rows.at(-1)).toEqual({ ...rows[0], line: 5000 });
  });

  it("un texte sans fin est refusé avec une phrase claire", () => {
    expect(() => quick(() => priceRowsFromText(`${good}\n`.repeat(40_000)))).toThrow(/trop long/);
  });
});

describe("relevé bancaire et catalogue fournisseur (C13-089)", () => {
  it(
    "relevé aux colonnes et aux lignes sans fin",
    () => {
      const wide = `date;libelle;montant${rows(20_000, (i) => `;c${i}`).replaceAll("\n", "")}\n`;
      const r = quick(() => parseCsvStatement(wide + "01/12/2026;Loyer;-10,00\n".repeat(20_000)));
      expect(r.rows).toHaveLength(20_000);
      expect(quick(() => parseCsvStatement(`date;libelle;montant\n${"x;y;z\n".repeat(300_000)}`)).errors).toHaveLength(
        200,
      );
    },
    HEAVY,
  );

  it("relevé trop long : refusé avec un message, jamais coupé en silence", () => {
    const blank = parseCsvStatement(`date;libelle;montant\n${";;\n".repeat(70_000)}01/12/2026;Loyer;-10,00`);
    expect(blank.errors.at(-1)!.message).toMatch(/découpez le relevé/);
  });

  it(
    "catalogue : trop de lignes refusé, milliers de fournisseurs rattachés sans tout reparcourir",
    () => {
      expect(() => readTable("a.csv", bytes("a;b\n".repeat(MAX_CSV_ROWS + 1)))).toThrow(/Trop de lignes/);
      expect(readTable("a.csv", bytes("a;b\n".repeat(MAX_CSV_ROWS)))).toHaveLength(MAX_CSV_ROWS);
      const suppliers = `Nom;Email\n${rows(8000, (i) => `Maison ${i};m${i}@exemple.test`)}`;
      const planning = `Fournisseur;Commande;Franco;Lun\n${rows(8000, (i) => `MAISON ${7999 - i};A/B;100;x`)}`;
      const r = quick(() =>
        readCatalogueFiles([
          { name: "f.csv", bytes: bytes(suppliers) },
          { name: "p.csv", bytes: bytes(planning) },
        ]),
      );
      expect(r.suppliers).toHaveLength(8000);
      expect(r.suppliers.every((s) => s.planning)).toBe(true);
    },
    HEAVY,
  );
});

describe("tableaux et fiches en PDF (C13-090)", () => {
  it(
    "une page aux dizaines de milliers de textes est gardée telle quelle",
    () => {
      const page = Array.from({ length: 60_000 }, (_, i) => ({ str: "x", x: 10, y: i * 10 }));
      expect(quick(() => tableFromPdfItems([page]))).toEqual([]);
    },
    HEAVY,
  );

  it("un registre ordinaire est toujours lu", () => {
    const line = (y: number, cells: string[]) => cells.map((str, i) => ({ str, x: 20 + i * 150, y }));
    const page = [
      ...line(700, ["Date", "Équipement", "Température"]),
      ...Array.from({ length: 30 }, (_, i) =>
        line(680 - i * 20 + (i % 2), [`${10 + (i % 18)}/11/2026 08:00`, "Frigo", "3"]),
      ).flat(),
    ];
    expect(tableFromPdfItems([page])[0]!.rows.length).toBeGreaterThanOrEqual(31);
  });

  it(
    "fiche du Club : une ligne sans fin est coupée",
    () => {
      const items = [
        { s: "Nbre Pax", x: 0, y: 700 },
        { s: "Prix / Pers", x: 90, y: 700 },
        { s: "1 PAX ".repeat(60_000), x: 0, y: 300 },
      ];
      const lines = sheetLines(items);
      expect(lines[1]!.text.length).toBeLessThanOrEqual(1000);
      expect(quick(() => parseClubSheet(lines))?.arrivals).toEqual([]);
    },
    HEAVY,
  );
});

describe("historique HACCP en CSV (C13-091)", () => {
  it("trop de lignes : refusé avec un message, jamais coupé en silence", async () => {
    const csv = `date;equipement;temperature\n${"x;y;z\n".repeat(30_000)}`;
    await expect(openHistoryFile("a.csv", bytes(csv))).rejects.toThrow(/période plus courte/);
  });
});
