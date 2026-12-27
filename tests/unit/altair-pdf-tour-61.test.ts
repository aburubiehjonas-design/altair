import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { cellWords } from "@/lib/pdf-engine/cell-marks";
import type { Item, Table } from "@/lib/pdf-engine/docx";
import { signsMissing } from "@/lib/pdf-engine/retention";
import type { PlacedWord } from "@/lib/pdf-engine/rows";
import { commonSize } from "@/lib/pdf-engine/slide-rewrite";
import { editableSlides } from "@/lib/pdf-engine/slide-text";
import {
  dateOrder,
  frenchDate,
  numberStyle,
  pageGrid,
  readAmount,
  readMeasure,
  readMoney,
} from "@/lib/pdf-engine/tables";
import { flowPages } from "@/lib/pdf-engine/word-flow";

describe("« PDF en Excel » : dates et nombres à l'américaine", () => {
  it("un seul jour au-delà de 12 donne l'ordre de tout le document", async () => {
    expect(await parMorceaux(dateOrder(["06/22/2015", "07/01/2015", "Riz"]))).toBe("mois");
    expect(await parMorceaux(dateOrder(["22/06/2015", "07/01/2015"]))).toBe("jour");
    expect(await parMorceaux(dateOrder(["07/01/2015"]))).toBe("jour");
    expect(await parMorceaux(dateOrder(["06/22/2015", "22/06/2015"]))).toBe("inconnu");
    // Une faute de frappe parmi beaucoup de dates françaises ne change rien.
    expect(await parMorceaux(dateOrder([...Array<string>(30).fill("22/06/2015"), "06/22/2015"]))).toBe("jour");
  });
  it("le 1er juillet américain ne devient pas le 7 janvier", () => {
    expect(frenchDate("07/01/2015", "mois")).toBe("01/07/2015");
    expect(frenchDate("06/22/2015", "mois")).toBe("22/06/2015");
    expect(frenchDate("07/01/2015", "jour")).toBe("07/01/2015");
    expect(frenchDate("Riz", "mois")).toBeNull();
  });
  it("document qui mélange les deux : une date ambiguë reste du texte", () => {
    expect(frenchDate("07/01/2015", "inconnu")).toBeNull();
    expect(frenchDate("07/07/2015", "inconnu")).toBe("07/07/2015");
    expect(frenchDate("22/06/2015", "inconnu")).toBe("22/06/2015");
    expect(frenchDate("06/22/2015", "inconnu")).toBe("22/06/2015");
  });
  it("« 1,234.56 » est un nombre", () => {
    expect(readAmount("1,234.56")).toEqual({ value: "1234.56", euros: false });
    expect(readAmount("-12,345,678")?.value).toBe("-12345678");
    for (const s of ["0,123.45", "1,23.45", "1,234.567"]) expect(readAmount(s), s).toBeNull();
  });
  it("« 4,500 » vaut 4500 dans un document anglais, 4,5 dans un document français, et reste du texte dans le doute", async () => {
    const style = async (...texts: string[]) => (await parMorceaux(numberStyle(texts))).style;
    expect(await style("4,500", "1,234.56")).toBe("point");
    expect(await style("Growth of the market", "This is from the supplier", "4,500")).toBe("point");
    expect(await style("Beurre", "0,250", "12,50 €", "4,500")).toBe("virgule");
    // Titres numérotés, TVA et poids d'un document français : jamais des preuves d'anglais.
    expect(await style("1.1 Viandes", "1.2 Poissons", "1.3 Légumes", "4,500")).toBe("virgule");
    expect(await style("Produit", "Poids", "TVA", "4,500 kg", "5.5 %", "5.5 %", "5.5 %")).toBe("virgule");
    expect(await style("Produit", "4,500", "1,234.56")).toBe("inconnu");
    expect(await style("4,500", "12/05/2026", "10-20%", "1.2")).toBe("inconnu");
    expect(await style("12,50", "1,234.56")).toBe("inconnu");
    expect(readAmount("4,500", "point")?.value).toBe("4500");
    expect(readAmount("4,500", "virgule")?.value).toBe("4.500");
    expect(readAmount("4,500", "inconnu")).toBeNull();
    expect(readAmount("4,500 €", "point")).toEqual({ value: "4500", euros: true });
    expect(readMoney("€4,500", "point")).toEqual({ number: "4500", euros: true });
    expect(readMeasure("1,250 kg", "point")).toEqual({ number: "1250", unit: "kg" });
  });
});

describe("« PDF en Excel » : un mot resserré par la police n'est pas deux cases", () => {
  const WIDE = 5;
  const word = (x: number, y: number, text: string): PlacedWord => ({
    x0: x,
    x1: x + text.length * WIDE,
    y0: y,
    y1: y + 10,
    text,
  });
  /** Chaque texte écrit d'un geste. */
  const letters = (shows: [x: number, y: number, text: string][]) =>
    shows.flatMap(([x, y, text], show) =>
      [...text].map((_, i) => ({ x0: x + i * WIDE, x1: x + (i + 1) * WIDE, y: y + 8, show })),
    );
  const twice = (a: string, b: string) => {
    const at = 10 + a.length * WIDE + 0.5;
    const words = [0, 20].map((y) => ({ ...word(10, y, a + b), x1: at + b.length * WIDE }));
    const shows = [0, 20].flatMap((y): [number, number, string][] => [
      [10, y, a],
      [at, y, b],
    ]);
    return cellWords(words, letters(shows)).map((w) => w.text);
  };
  it("la suite d'un mot, une apostrophe et « 25th » restent collées", () => {
    for (const [a, b] of [
      ["A", "vicenna"],
      ["Avicenna", "’s"],
      ["25", "th"],
    ] as const)
      expect(twice(a, b)).toEqual([a + b, a + b]);
  });
  it("deux nombres, eux, sont toujours séparés", () => {
    expect(twice("98", "300")).toEqual(["98", "300", "98", "300"]);
  });
});

describe("« PDF en Excel » : tableaux serrés", () => {
  const at = (x0: number, x1: number, y: number, text: string): PlacedWord => ({ x0, x1, y0: y, y1: y + 10, text });
  it("un libellé suivi de points ne se colle pas au premier montant", () => {
    const rows = ["Loyer", "Eau", "Gaz"].flatMap((t, i) => [
      at(10, 98, i * 14, `${t}. . . . . . . `),
      at(100, 125, i * 14, `${i + 1}43,20`),
    ]);
    expect(pageGrid(rows).grid.map((r) => r.filter(Boolean).at(-1))).toEqual(["143,20", "243,20", "343,20"]);
  });
  it("une ligne de paragraphe justifié reste une phrase, une ligne de nombres reste un tableau", () => {
    const line = (y: number, texts: string[]) => texts.map((t, i) => at(i * 42, i * 42 + 32, y, t));
    const text = "le potentiel client doit bien comprendre".split(" ");
    expect(pageGrid(line(0, text)).grid).toEqual([[text.join(" ")]]);
    expect(pageGrid(line(0, ["11", "12", "13", "14", "15", "16"])).grid[0]).toHaveLength(6);
  });
  it("un nombre large qui déborde garde sa colonne", () => {
    const rows = [0, 14, 28, 42, 56, 70].flatMap((y) => [
      at(10, 40, y, "Vols"),
      at(80, 95, y, "60,3"),
      at(110, 125, y, "35,9"),
    ]);
    // Le titre au-dessus des deux colonnes les réunissait, et le dernier total y perdait son second nombre.
    rows.push(at(10, 40, 84, "Total"), at(70, 95, 84, "8 263,3"), at(100, 125, 84, "1 071,6"));
    expect(pageGrid(rows).grid.at(-1)).toEqual(["Total", "8 263,3", "1 071,6"]);
  });
});

describe("« PDF en Word » : le même tableau en plusieurs exemplaires", () => {
  const table = (rows: string[][]): Table =>
    ({
      kind: "table",
      left: 50,
      before: 0,
      borders: true,
      cols: rows[0]!.map(() => 100),
      rows: rows.map((r) => ({
        height: 20,
        cells: r.map((text) => ({ content: [{ kind: "para", runs: [{ text }], before: 0, line: 12 }] })),
      })),
    }) as unknown as Table;
  const rows = [
    ["Date", "Relevé"],
    ["Lundi", ""],
    ["Mardi", ""],
    ["Mercredi", ""],
    ["Jeudi", ""],
  ];
  const count = (pages: Item[][]) => pages.flat().reduce((n, x) => n + (x.kind === "table" ? x.rows.length : 0), 0);
  it("aucune ligne n'est prise pour un titre répété", () => {
    for (const n of [5, 3, 2]) {
      const one = rows.slice(0, n);
      expect(count(flowPages([[table(one)], [table(one)]], [740, 740], 800).pages)).toBe(2 * n);
    }
  });
});

describe("rien de perdu, même dans un autre ordre", () => {
  it("lettres, chiffres et parenthèses comptés un par un", async () => {
    expect(await signsMissing("offset 1.00 4 (Tibet)", "Tibet () offset 1. 00 4")).toBe(0);
    expect(await signsMissing("Le Tibet (Chine) [1]", "Le Tibet Chine 1")).toBe(4);
    expect(await signsMissing("• Riz", "Riz")).toBe(0);
  });
});

describe("« PDF en PowerPoint »", () => {
  it("le format le plus courant est choisi ; rien à faire quand il n'y en a qu'un", () => {
    const [a4, wide] = [
      { width: 595, height: 842 },
      { width: 842, height: 595 },
    ];
    expect(commonSize([a4, wide, wide])).toEqual(wide);
    expect(commonSize([a4, wide])).toEqual(a4);
    expect(commonSize([a4, { width: 595.3, height: 841.9 }])).toBeNull();
  });
  it("un signe de commande n'est jamais écrit en toutes lettres", async () => {
    const name = "ppt/slides/slide1.xml";
    const file = zipSync({
      [name]: strToU8("<p:sld><p:sp><a:p><a:r><a:t>Le_x0003_flan_x0009_</a:t></a:r></a:p></p:sp></p:sld>"),
    });
    const made = await editableSlides(file);
    expect(strFromU8(unzipSync(made!.file)[name]!)).toContain("<a:t>Le flan_x0009_</a:t>");
  });
});
