import { describe, expect, it } from "vitest";
import { matchDocument } from "@/lib/finance";
import { nomsProches } from "@/lib/ialtair/noms";
import { parseDeliveryNoteText, readQuality } from "@/lib/ocr/delivery-note-text";
import { matchPhotoLot } from "@/lib/services/purchasing/product-photo-lot-rules";
import * as lines from "@/lib/stock/invoice-line-pricing";

/** Audit 360°, chantier 13, tour 31 : comparer deux grandes listes n'arrête plus le serveur. Noms fictifs. */
const code = (i: number): string => (i < 26 ? "" : code(Math.floor(i / 26) - 1)) + String.fromCharCode(97 + (i % 26));
const word = (i: number) => `mot${code(i)}`;
const list = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const duration = (f: () => unknown) => {
  const from = performance.now();
  f();
  return performance.now() - from;
};
/** Marge large pour une machine d'essai lente : sans la correction, chaque cas prend plusieurs secondes de plus. */
const LIMIT_MS = 2500;

describe("comparaisons de grandes listes (C13-096 à C13-099)", () => {
  it("un lot de 2 000 photos aux noms très proches se range sans bloquer", () => {
    const words = list(12, word);
    const files = list(2000, (i) => `${words.filter((_, bit) => ((i + 1) >> bit) & 1).join("-")}.jpg`);
    const items = list(1000, (i) => ({ id: String(i), name: `${words.join(" ")} ${i}`, photo: "aucune" as const }));
    expect(duration(() => matchPhotoLot(files, items))).toBeLessThan(LIMIT_MS * 2);
  }, 90_000);

  it("une longue question à IA.LTAIR sur un gros catalogue", () => {
    const names = list(5000, (i) => `${word(i)} ${word(i + 5000)} ${word(i + 10_000)}`);
    const question = list(100, (i) => `${word(i * 7 + 900)}qz`).join(" ");
    expect(duration(() => nomsProches(question, names))).toBeLessThan(LIMIT_MS);
    expect(nomsProches("saumn frais", ["Saumon frais", "Thon"])).toEqual([{ ecrit: "saumn", lu: "saumon" }]);
  }, 60_000);

  it("plusieurs années de lignes de factures", () => {
    const items = list(3000, (i) => ({
      id: String(i),
      name: `${word(i)} ${word(i % 50)}`,
      unit: "kg",
      packSize: null,
      aliases: [`${word(i)} extra`],
      references: [`REF${i}`],
    }));
    const match = lines.invoiceLineMatcher(items, new Map());
    const ms = duration(() => {
      for (let i = 0; i < 5000; i++) match({ label: `${word(i % 3000)} extra ${i}`, quantity: "1" }, "Fournisseur");
    });
    expect(ms).toBeLessThan(LIMIT_MS);
    expect(match({ label: `${word(1234)} extra`, quantity: "1" }, "Fournisseur")).toMatchObject({ itemId: "1234" });
  }, 60_000);

  it("un long bon de livraison face à une grosse commande", () => {
    const names = list(300, (i) => `${word(i)} ${word(i + 300)} ${word(i + 600)}`);
    const text = list(3000, (i) => `${word(i + 5000)} ${word(i + 9000)} zz${word(i)} 2 kg 3,50 7,00`).join("\n");
    expect(duration(() => readQuality(parseDeliveryNoteText(text, names), names))).toBeLessThan(LIMIT_MS);
    const expected = names.map((name, i) => ({
      lineId: String(i),
      itemId: String(i),
      name,
      unit: "kg",
      aliases: list(20, (k) => `${name} ${k}`),
      quantity: "1",
      unitPriceHt: "1",
    }));
    const doc = list(200, (i) => ({ label: `${word(i)} ${word(i + 300)}`, quantity: "1", unit: "kg" }));
    let matched = 0;
    expect(
      duration(() => (matched = matchDocument(expected, doc).lines.filter((l) => l.expected && l.doc).length)),
    ).toBeLessThan(LIMIT_MS);
    expect(matched).toBe(200);
  }, 60_000);

  it("une lettre mal lue reste corrigée d'après les produits commandés, jamais entre deux mots possibles", () => {
    const read = (label: string, names: string[]) => parseDeliveryNoteText(`${label} 2 kg`, names).lines[0]?.label;
    expect(read("Cétes de Provence", ["Côtes de Provence"])).toContain("cotes");
    expect(read("Farine TSS", ["Farine T55"])).toBe("Farine t55");
    expect(read("Saumxn", ["Saumon", "Saumen"])).toBeUndefined();
  });
});
