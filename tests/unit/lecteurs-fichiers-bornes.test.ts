import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseCsvStatement } from "@/lib/bank/statement";
import { sheetLines, parseClubSheet } from "@/lib/groups/club-pdf";
import { tableFromPdfItems } from "@/lib/imports/haccp-history";
import { MAX_CSV_ROWS, readPriceFile, readTable, XLSX_MAX_TAGS } from "@/lib/imports/price-list";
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

describe("classeur Excel démesuré (C13-171)", () => {
  const cell = (s: string, at = "") => `<c${at && ` r="${at}"`} t="inlineStr"><is><t>${s}</t></is></c>`;
  /** Classeur de `count` feuilles identiques : une ligne de titres, puis `rows` fois `row`. */
  const workbook = (count: number, head: string, row: string, rows: number) => {
    const each = (f: (i: number) => string) => Array.from({ length: count }, (_, i) => f(i)).join("");
    const sheet = strToU8(`<worksheet><sheetData><row>${head}</row>${row.repeat(rows)}</sheetData></worksheet>`);
    return zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook><sheets>${each((i) => `<sheet name="F${i}" r:id="r${i}"/>`)}</sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships>${each((i) => `<Relationship Id="r${i}" Target="worksheets/s${i}.xml"/>`)}</Relationships>`,
      ),
      ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`xl/worksheets/s${i}.xml`, sheet])),
    });
  };
  const titles = cell("Produit") + cell("Prix");

  it("une case loin à droite sur de nombreuses lignes : refusé avec un message", () => {
    const file = workbook(10, titles, `<row>${cell("x", "ADT1")}</row>`, 3000);
    expect(() => readPriceFile("tarif.xlsx", file)).toThrow(/trop de lignes et de colonnes/);
  });
  it("une seule ligne aux cases sans fin : refusé", () => {
    const file = workbook(1, titles, `<row>${"<c/>".repeat(1_400_000)}</row>`, 1);
    expect(() => readPriceFile("tarif.xlsx", file)).toThrow(/trop de lignes et de colonnes/);
  });
  it("des centaines de tableaux côte à côte sur chaque feuille : refusé", () => {
    const file = workbook(3, titles.repeat(100), "<row/>", 1000);
    expect(() => readPriceFile("tarif.xlsx", file).list()).toThrow(/Trop de tableaux ou de feuilles/);
  });
  it.each([
    ["textes partagés vides", "xl/sharedStrings.xml", "<si/>"],
    ["un seul texte partagé en morceaux", "xl/sharedStrings.xml", "<t/>"],
    ["styles", "xl/styles.xml", '<xf numFmtId="1"/>'],
    ["formats", "xl/styles.xml", "<numFmt/>"],
    ["liens", "xl/_rels/workbook.xml.rels", "<Relationship/>"],
  ])("%s sans fin : refusé avant de remplir la mémoire (C13-176)", (_name, path, tag) => {
    const many = tag.repeat(XLSX_MAX_TAGS + 1);
    const xml = tag === "<t/>" ? `<si>${many}</si>` : tag.startsWith("<xf") ? `<cellXfs>${many}</cellXfs>` : many;
    const file = zipSync({ ...unzipSync(workbook(1, titles, "", 1)), [path]: strToU8(xml) });
    expect(() => readTable("tarif.xlsx", file, { typed: true })).toThrow(/trop de textes ou de styles/);
  });
  it("une seule case aux morceaux sans fin : refusé (C13-176)", () => {
    const file = workbook(1, titles, `<row><c t="inlineStr">${"<t/>".repeat(4_100_000)}</c></row>`, 1);
    expect(() => readPriceFile("tarif.xlsx", file)).toThrow(/trop de lignes et de colonnes/);
  });
  it("textes partagés, en morceaux et avec codes : lus comme avant, coupés à la limite d'Excel", () => {
    const sheet = `<worksheet><sheetData><row>${[0, 1, 2].map((i) => `<c t="s"><v>${i}</v></c>`).join("")}</row></sheetData></worksheet>`;
    const strings = `<sst><si><t>Cr&#232;me</t></si><si><r><t>A &amp; </t></r><r><t/></r><r><t>B</t></r></si><si><t>${"&amp;".repeat(40_000)}</t></si></sst>`;
    const file = zipSync({
      ...unzipSync(workbook(1, "", "", 1)),
      "xl/worksheets/s0.xml": strToU8(sheet),
      "xl/sharedStrings.xml": strToU8(strings),
    });
    expect(readTable("t.xlsx", file)).toEqual([["Crème", "A & B", "&".repeat(32_767)]]);
  });
  it("un gros classeur ordinaire est toujours lu en entier", () => {
    const file = workbook(12, titles, `<row>${cell("Tomate")}${cell("2,50")}</row>`, 4000);
    const { list } = readPriceFile("tarif.xlsx", file);
    expect(list().rows).toHaveLength(4000);
  });
});
