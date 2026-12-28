import { zipSync, strToU8, strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docx, type Para } from "@/lib/pdf-engine/docx";
import { officeLocked, officeRefusal } from "@/lib/pdf-engine/office";
import { signsChanged } from "@/lib/pdf-engine/retention";
import type { PlacedWord } from "@/lib/pdf-engine/rows";
import { gridText, pageRules, ruledTables } from "@/lib/pdf-engine/ruled";
import { readMoney } from "@/lib/pdf-engine/tables";
import { type WordPage } from "@/lib/pdf-engine/word-layout";
import { pageItems } from "@/lib/pdf-engine/word-page";

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** Ancien document Office : un contenu posé au deuxième secteur. */
const old = (content: number[]) => {
  const b = new Uint8Array(2048);
  b.set(OLE);
  b.set(content, 1024);
  return b;
};
const BOF = [0x09, 0x08, 0x10, 0, 0, 0x06, 0x05, 0, ...new Array<number>(12).fill(0)];

describe("documents protégés par un mot de passe", () => {
  it("anciens Excel et Word reconnus dans l'en-tête de leur contenu", () => {
    expect(officeLocked(old([...BOF, 0x2f, 0, 2, 0, 1, 0]))).toBe(true);
    expect(officeLocked(old([...BOF, 0xe1, 0, 2, 0, 0xb0, 4]))).toBe(false);
    expect(officeLocked(old([0xec, 0xa5, 0xc1, 0, 0, 0, 0, 0, 0, 0, 0, 0x13]))).toBe(true);
    expect(officeLocked(old([0xec, 0xa5, 0xc1, 0, 0, 0, 0, 0, 0, 0, 0, 0x12]))).toBe(false);
    expect(officeLocked(new Uint8Array(OLE))).toBe(false);
  });
  it("OpenDocument reconnu à la liste de ses fichiers", () => {
    const odt = (manifest: string) => zipSync({ "META-INF/manifest.xml": strToU8(manifest) });
    expect(officeLocked(odt("<manifest:encryption-data/>"))).toBe(true);
    expect(officeLocked(odt("<manifest:file-entry/>"))).toBe(false);
    expect(officeLocked(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBe(false);
  });
  it("le refus le dit, et dit quoi faire", () => {
    expect(officeRefusal("a.xls", old([...BOF, 0x2f, 0, 2, 0, 1, 0]))).toMatch(
      /protégé par un mot de passe.*retirez-le/,
    );
  });
});

describe("« PDF en Word » : mots surlignés", () => {
  const word = (text: string, x: number, y = 100): PlacedWord => ({ text, x0: x, x1: x + 40, y0: y, y1: y + 10 });
  const line = [word("Loyer", 50), word("mensuel", 93), word("charges", 136), word("comprises", 179)];
  /** Page blanche, une zone de couleur. */
  const convert = (x0: number, x1: number, words = line) => {
    const [width, height] = [595, 200];
    const data = new Uint8Array(width * height * 3).fill(255);
    for (let y = 98; y < 112; y++) for (let x = x0; x < x1; x++) data.set([0xff, 0xff, 0x00], (y * width + x) * 3);
    const page: WordPage = { w: width, h: height, blocks: [[words]], zones: [], images: [] };
    const raster = { image: { width, height, per: 3 as const, data }, scale: 1, paper: null };
    return pageItems(page, undefined, raster, { left: 50, right: 50, top: 40 })[0] as Para;
  };
  it("le fond suit les mots, pas toute la ligne", () => {
    const p = convert(92, 177);
    expect(p.shade).toBeNull();
    expect(p.runs.map((r) => [r.text, r.back])).toEqual([
      ["Loyer ", undefined],
      ["mensuel charges", "ffff00"],
      [" comprises", undefined],
    ]);
    const out = unzipSync(
      docx([{ w: 595, h: 200, margin: { left: 50, right: 50, top: 40, bottom: 40 }, pages: [[p]] }], "t"),
    );
    expect(strFromU8(out["word/document.xml"]!).match(/<w:shd [^>]*ffff00/g)).toHaveLength(1);
  });
  it("un paragraphe entièrement coloré garde son fond, une seule fois", () => {
    const p = convert(40, 300);
    expect(p.shade).toBe("ffff00");
    expect(p.runs).toHaveLength(1);
    expect(p.runs[0]!.back).toBeUndefined();
  });
});

describe("signes changés par une réécriture", () => {
  it("apostrophe devenue un chiffre : signalée ; mots recollés, lettres liées ou points en moins : non", async () => {
    expect(await signsChanged("L’étude", "L9étude")).toEqual({ count: 1, signs: ["’"] });
    const none = { count: 0, signs: [] };
    expect(await signsChanged("L’étude du flan", "L’ét ude\ndu ﬂan")).toEqual(none);
    expect(await signsChanged("Total .... 12", "Total 12")).toEqual(none);
  });
  it("texte relu vide, ou très long et tout changé : compté sans garder chaque signe", async () => {
    expect(await signsChanged("a".repeat(500_000), "")).toEqual({ count: 0, signs: [] });
    expect(await signsChanged("a".repeat(500_000), "b")).toEqual({ count: 500_000, signs: ["a"] });
  });
});

describe("« PDF en Excel » : monnaies", () => {
  it("monnaie écrite devant, ou étrangère : un nombre qui s'additionne", () => {
    expect(readMoney("€ 12,50")).toEqual({ number: "12.50", euros: true });
    expect(readMoney("€1,234.56")).toEqual({ number: "1234.56", euros: true });
    expect(readMoney("-$129,08")).toEqual({ number: "-129.08", unit: "$" });
    expect(readMoney("$1,234.56")).toEqual({ number: "1234.56", unit: "$" });
    expect(readMoney("£ -3.20")).toEqual({ number: "-3.20", unit: "£" });
    expect(readMoney("1 234,50 CHF")).toEqual({ number: "1234.50", unit: "CHF" });
    expect(readMoney("12,50 €")).toEqual({ number: "12.50", euros: true });
  });
  it("écriture ambiguë, code ou phrase : laissés en texte", () => {
    for (const s of ["€1,234", "$ 0612345678", "12,50", "$HOME", "12 à 15 €", "€", "£12.345"])
      expect(readMoney(s), s).toBeNull();
  });
});

describe("tableau tracé dont la ligne de titres n'a que sa couleur", () => {
  /** Cadre et deux colonnes tracés, une bande foncée de 20 points en haut, aucun trait sous elle. */
  const table = (dark: number) => {
    const [width, height] = [300, 150];
    const data = new Uint8Array(width * height).fill(255);
    const box = (x0: number, y0: number, x1: number, y1: number, v: number) => {
      for (let y = y0; y < y1; y++) data.fill(v, y * width + x0, y * width + x1);
    };
    box(20, 20, 280, 40, dark);
    for (const y of [19, 60, 80]) box(20, y, 281, y + 1, 0);
    for (const x of [20, 150, 280]) box(x, 19, x + 1, 81, 0);
    const at = (text: string, x: number, y: number): PlacedWord => ({ text, x0: x, x1: x + 30, y0: y, y1: y + 10 });
    const words = [
      ...[at("Produit", 30, 25), at("Prix", 160, 25), at("Flan", 30, 45), at("4,50", 160, 45)],
      ...[at("Tarte", 30, 65), at("6,00", 160, 65)],
    ];
    return ruledTables(words, pageRules(words, { width, height, per: 1, data }, width, height)!).map(gridText);
  };
  it("les titres restent sur leur propre ligne", () => {
    const rows = [
      ["Produit", "Prix"],
      ["Flan", "4,50"],
      ["Tarte", "6,00"],
    ];
    expect(table(60)).toEqual([rows]);
    expect(table(225)).toEqual([rows]);
  });
  it("sans couleur ni trait, rien n'est inventé", () => {
    expect(table(255)[0]).toHaveLength(2);
  });
});

describe("« PDF en Word » : retours à la ligne voulus", () => {
  const line = (text: string, y: number): PlacedWord[] => {
    let x = 50;
    return text.split(" ").map((t) => {
      const w = { text: t, x0: x, x1: x + t.length * 5, y0: y, y1: y + 10 };
      x = w.x1 + 3;
      return w;
    });
  };
  const paragraphs = (...blocks: string[][]) => {
    let y = 50;
    const placed = blocks.map((b) => {
      y += 20;
      return b.map((t) => line(t, (y += 12)));
    });
    const page: WordPage = { w: 595, h: 842, blocks: placed, zones: [], images: [] };
    const items = pageItems(page, undefined, undefined, { left: 50, right: 50, top: 40 }) as Para[];
    return items.map((p) => p.runs.map((r) => r.text).join(""));
  };
  const long = Array(15).fill("texte").join(" ");
  it("une adresse de deux lignes au-dessus d'un texte qui va plus loin", () => {
    expect(paragraphs(["Boulangerie Dupont", "12 rue Basse"], [long]).slice(0, 2)).toEqual([
      "Boulangerie Dupont",
      "12 rue Basse",
    ]);
  });
  it("une longue liste de lignes courtes", () => {
    const list = [
      "Flan",
      "Tarte aux pommes",
      "Riz au lait",
      "Mousse",
      "Baba",
      "Crème brûlée",
      "Sorbet",
      "Île flottante",
    ];
    expect(paragraphs(list)).toEqual(list);
  });
  it("un vrai paragraphe se referme toujours", () => {
    expect(paragraphs([long, long, "fin du texte"])).toHaveLength(1);
  });
});
