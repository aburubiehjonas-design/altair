import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { optionShown, searchTools, toolById } from "@/lib/pdf-engine/catalog";
import { isOddNegative, missingCells } from "@/lib/pdf-engine/excel";
import { oneWordPerLine } from "@/lib/pdf-engine/parse";
import { missingAmounts } from "@/lib/pdf-engine/retention";
import { RESULT_TTL_MS } from "@/lib/pdf-engine/limits";
import { listOwnerResults, storeResults } from "@/lib/pdf-engine/results";
import { findRules } from "@/lib/pdf-engine/ruled";
import { pageGrid, readAmount, readPercent, type PlacedWord } from "@/lib/pdf-engine/tables";
import { xlsxBook } from "@/lib/reports/xlsx";

/** Mots posés comme sur une page : une ligne = [abscisse, texte] ; police de 10 points, 5 points par lettre. */
function page(lines: [number, string][][], pitch = 14): PlacedWord[] {
  return lines.flatMap((line, i) =>
    line.flatMap(([x, s]) => {
      let at = x;
      return s.split(" ").map((text) => {
        const w = { x0: at, x1: at + text.length * 5, y0: 100 + i * pitch, y1: 110 + i * pitch, text };
        at = w.x1 + 2.8;
        return w;
      });
    }),
  );
}

describe("PDF en Excel : lignes et colonnes", () => {
  it("tableau simple : une case par colonne, libellés gardés entiers, cases vides à leur place", () => {
    const { grid, tables } = pageGrid(
      page([
        [
          [50, "Désignation"],
          [250, "Qté"],
          [320, "Prix HT"],
          [400, "Total"],
        ],
        [
          [50, "Tomates grappe bio"],
          [255, "12"],
          [325, "2,35"],
          [400, "28,20"],
        ],
        [
          [50, "Remise"],
          [400, "-3,00"],
        ],
        [
          [50, "Huile d'olive"],
          [255, "2"],
          [325, "38,00"],
          [400, "76,00"],
        ],
      ]),
    );
    expect(tables).toBe(1);
    expect(grid).toEqual([
      ["Désignation", "Qté", "Prix HT", "Total"],
      ["Tomates grappe bio", "12", "2,35", "28,20"],
      ["Remise", "", "", "-3,00"],
      ["Huile d'olive", "2", "38,00", "76,00"],
    ]);
  });
  it("une quantité voisine d'un prix ne fabrique jamais un faux montant", () => {
    const { grid } = pageGrid(
      page([
        [
          [50, "Vin"],
          [200, "3"],
          [211, "150,00"],
        ],
        [
          [50, "Eau"],
          [200, "4"],
          [211, "210,00"],
        ],
      ]),
    );
    expect(grid[0]).toEqual(["Vin", "3", "150,00"]);
    // Un vrai séparateur de milliers (espace fine) reste, lui, dans la même case.
    expect(
      pageGrid(
        page([
          [
            [50, "Total"],
            [200, "3 150,00"],
          ],
        ]),
      ).grid,
    ).toEqual([["Total", "3 150,00"]]);
  });
  it("une ligne qui enjambe les colonnes ne les efface pas", () => {
    const body = Array.from({ length: 6 }, (_, i): [number, string][] => [
      [50, `Article ${i}`],
      [200, "1"],
      [300, "5,00"],
    ]);
    const { grid } = pageGrid(
      page([
        ...body,
        [
          [50, "Arrêté la présente facture à la somme de"],
          [300, "30,00"],
        ],
      ]),
    );
    expect(grid[0]).toEqual(["Article 0", "1", "5,00"]);
    expect(grid.at(-1)!.join(" ")).toContain("somme de");
    expect(grid.at(-1)!.at(-1)).toBe("30,00");
  });
  it("deux tableaux séparés gardent chacun leurs colonnes ; un texte simple reste ligne par ligne", () => {
    const a = page([
      [
        [50, "Client"],
        [200, "Ville"],
      ],
      [
        [50, "Leroy"],
        [200, "Paris"],
      ],
    ]);
    const b = page([
      [
        [50, "Total"],
        [120, "10,00"],
      ],
      [
        [50, "TVA"],
        [120, "2,00"],
      ],
    ]).map((w) => ({
      ...w,
      y0: w.y0 + 200,
      y1: w.y1 + 200,
    }));
    const r = pageGrid([...a, ...b]);
    expect(r.tables).toBe(2);
    expect(r.grid[2]).toEqual([]);
    expect(r.grid[3]).toEqual(["Total", "10,00"]);
    expect(pageGrid(page([[[50, "Bonjour à tous"]]]))).toEqual({ grid: [["Bonjour à tous"]], tables: 0 });
    expect(pageGrid([])).toEqual({ grid: [], tables: 0 });
  });
  it("nombres : seulement les écritures sans ambiguïté", () => {
    expect(readAmount("1 234,56 €")).toEqual({ value: "1234.56", euros: true });
    expect(readAmount("1.234,56")).toEqual({ value: "1234.56", euros: false });
    expect(readAmount("−12,5")).toEqual({ value: "-12.5", euros: false });
    expect(readAmount("12.50")?.value).toBe("12.50");
    expect(readAmount("1 250")?.value).toBe("1250");
    for (const s of [
      "12.345",
      "0612345678",
      "06 12 34 56 78",
      "980 376 040",
      "98037604000012",
      "5,5 %",
      "12/12/2026",
      "A4",
    ])
      expect(readAmount(s), s).toBeNull();
    expect(readAmount("+2,5")?.value).toBe("2.5");
    expect(readAmount("+33")).toBeNull();
  });
  it("pourcentages : la fraction est écrite sans calcul, le reste n'est pas un pourcentage", () => {
    expect(readPercent("5,5 %")).toEqual({ number: "0.055", percent: 1 });
    expect(readPercent("-10%")).toEqual({ number: "-0.10", percent: 0 });
    expect(readPercent("+120,25 %")).toEqual({ number: "1.2025", percent: 2 });
    for (const s of ["%", "35 % MG", "5,5", "1 000 %", "12345 %"]) expect(readPercent(s), s).toBeNull();
  });
  it("un titre à gauche rejoint ses montants à droite ; une colonne de texte seule garde la sienne", () => {
    const rows = [
      [
        [50, "Charge"],
        [150, "Mars"],
      ],
      ...["Loyer", "Eau", "Gaz"].map((t) => [
        [50, t],
        [190, "143,20"],
      ]),
    ] as [number, string][][];
    expect(pageGrid(page(rows)).grid[0]).toEqual(["Charge", "Mars"]);
    rows[2]!.splice(1, 0, [150, "ici"]);
    expect(pageGrid(page(rows)).grid[2]).toEqual(["Eau", "ici", "143,20"]);
  });
});

describe("PDF en Excel : traits de la page", () => {
  /** Page de 100 points sur 200 : `ink` rend le gris de chaque point. */
  const raster = (ink: (x: number, y: number) => number) => ({
    width: 100,
    height: 200,
    per: 1 as const,
    data: Buffer.from(Uint8Array.from({ length: 20_000 }, (_, k) => ink(k % 100, Math.floor(k / 100)))),
  });
  // Une lettre haute de 14 points toutes les 18, collée au trait.
  const letter = (x: number, y: number) => x >= 52 && x <= 56 && y % 18 < 14;
  it("un trait touché par du texte à chaque ligne reste un seul trait", () => {
    const { down } = findRules(
      raster((x, y) => (x === 50 || letter(x, y) ? 0 : 255)),
      15,
    );
    expect(down).toHaveLength(1);
    expect(down[0]!.to - down[0]!.from).toBeGreaterThan(0.9);
  });
  it("du texte sans trait, ou le bord d'un aplat, n'en est pas un", () => {
    expect(
      findRules(
        raster((x, y) => (letter(x, y) ? 0 : 255)),
        15,
      ).down,
    ).toEqual([]);
    expect(
      findRules(
        raster((x, y) => (x >= 50 || letter(x + 6, y) ? 0 : 255)),
        15,
      ).down,
    ).toEqual([]);
  });
});

describe("PDF en Excel : contrôle des montants", () => {
  it("une quantité et un prix voisins ne se lisent pas comme un seul montant", async () => {
    const row = "Boeuf 3 150,00 450,00";
    expect(await missingAmounts("150,00\n450,00", row)).toEqual(["150,00"]);
    expect(await missingAmounts("150,00\n450,00", oneWordPerLine(row))).toEqual([]);
    expect(await missingAmounts(oneWordPerLine("150,00 450,00"), oneWordPerLine("3 450,00"))).toEqual(["150,00"]);
  });
  it("montants négatifs à la comptable repérés, le reste non", () => {
    expect(["(20,00)", "5,00-", "(1 234,50 €)"].every(isOddNegative)).toBe(true);
    expect(["-5,00", "(2)", "5 %", "0612345678", "20,00", "3-4"].some(isOddNegative)).toBe(false);
  });
});

describe("classeur Excel de plusieurs feuilles", () => {
  const rows = [
    [{ text: "Total <HT> & co" }, null, { number: "1234.50", euros: true }],
    [{ date: 46000 }, { number: "3" }, { number: "2.35" }],
  ];
  it("écrit chaque case avec son type et des noms de feuilles valides et uniques", async () => {
    const f = unzipSync(
      await xlsxBook([
        { name: "Page 1/2", rows },
        { name: "page 1/2", rows: [] },
      ]),
    );
    const sheet = strFromU8(f["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("Total &lt;HT&gt; &amp; co");
    expect(sheet).toContain('<c r="C1" s="2"><v>1234.50</v></c>');
    expect(sheet).toContain('<c r="A2" s="3"><v>46000</v></c>');
    expect(sheet).toContain('<c r="C2" s="4"><v>2.35</v></c>');
    const names = [...strFromU8(f["xl/workbook.xml"]!).matchAll(/sheet name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(["Page 1 2", "page 1 2 2"]);
  });
  it("la relecture repère une case absente ou changée", async () => {
    const book = await xlsxBook([{ name: "a", rows }]);
    expect(await missingCells(book, [rows])).toBe(0);
    expect(await missingCells(book, [[...rows, [{ text: "oubliée" }]]])).toBe(1);
    expect(await missingCells(book, [[[rows[0]![0]!, null, { number: "9999.00" }], rows[1]!]])).toBe(1);
  });
});

describe("réglages et derniers fichiers", () => {
  it("un réglage n'apparaît que lorsqu'il sert", () => {
    const cible = toolById("compresser")!.options.find((o) => o.key === "cible")!;
    expect(optionShown(cible, { niveau: "equilibre" })).toBe(false);
    expect(optionShown(cible, { niveau: "cible" })).toBe(true);
    // Chaque condition vise un choix qui existe.
    for (const t of searchTools(""))
      for (const o of t.options) {
        if (!o.when) continue;
        const parent = t.options.find((x) => x.key === o.when!.key);
        expect(parent?.type === "select" && parent.choices.some((c) => c.value === o.when!.value), t.id).toBe(true);
      }
    expect(searchTools("tableau excel").map((t) => t.id)).toContain("pdf-vers-excel");
  });
  describe("derniers fichiers", () => {
    const before = process.env.ALTAIR_PDF_RESULTS_DIR;
    let dir = "";
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "recents-"));
      process.env.ALTAIR_PDF_RESULTS_DIR = dir;
    });
    afterAll(() => {
      if (before === undefined) delete process.env.ALTAIR_PDF_RESULTS_DIR;
      else process.env.ALTAIR_PDF_RESULTS_DIR = before;
      rmSync(dir, { recursive: true, force: true });
    });
    it("ceux de l'utilisateur seulement, jusqu'à leur effacement", async () => {
      const me = { organizationId: "org-a", userId: "u-1" };
      expect(await listOwnerResults(me)).toEqual([]);
      const path = join(dir, "x.pdf");
      writeFileSync(path, "abc");
      const file = { name: "menu.pdf", mime: "application/pdf", path, checks: [] };
      const { token } = await storeResults(me, [file], "fusionner");
      await storeResults({ ...me, userId: "u-2" }, [file], "fusionner");
      await storeResults({ ...me, organizationId: "org-b" }, [file]);
      const list = await listOwnerResults(me);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ token, tool: "fusionner", files: [{ name: "menu.pdf", size: 3 }] });
      expect(await listOwnerResults(me, Date.now() + RESULT_TTL_MS + 1000)).toEqual([]);
    });
  });
});
