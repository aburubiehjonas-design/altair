import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { oddRows } from "@/lib/pdf-engine/row-sums";

const look = (rows: string[][], read: (r: string[]) => boolean = () => true) =>
  parMorceaux(oddRows(rows, read, "virgule"));
const INVOICE = [
  ["Facture 12", "", "", ""],
  ["Article", "Qté", "Prix", "Total"],
  ["Farine", "3", "12,50", "37,50"],
  ["Sucre", "10", "1,20", "12,00"],
  ["Beurre", "4", "7,35", "29,40"],
  ["Lait", "12", "0,95", "11,40"],
  ["Sel", "2", "0,60", "1,20"],
  ["Huile", "6", "3,333", "20,00"],
  ["Total", "", "", "111,50"],
];
const change = (rows: string[][], row: number, column: number, text: string) =>
  rows.map((r, i) => (i === row ? r.map((c, k) => (k === column ? text : c)) : r));
const STATEMENT = [
  ["Date", "Libellé", "Débit", "Crédit", "Solde"],
  ["01/03", "Ancien solde", "", "", "1 000,00"],
  ["02/03", "Loyer", "300,00", "", "700,00"],
  ["03/03", "Remise", "", "50,00", "750,00"],
  ["04/03", "Frais", "12,10", "", "737,90"],
  ["05/03", "Chèque", "1 000,00", "", "-262,10"],
  ["06/03", "Virement", "", "500,00", "237,90"],
  ["07/03", "Prélèvement", "37,90", "", "200,00"],
];

describe("Tour 129 : un chiffre mal lu dans un scan se voit au calcul de sa ligne", () => {
  it("ne dit rien d'une facture juste, arrondis, titre et total compris", async () => {
    expect(await look(INVOICE)).toEqual([]);
  });
  it("nomme la ligne dont le produit ne tombe pas juste, première et dernière comprises", async () => {
    expect(await look(change(INVOICE, 4, 3, "24,40"))).toEqual([{ row: 4, why: "4 × 7,35 ne donne pas 24,4" }]);
    expect((await look(change(INVOICE, 2, 3, "87,50"))).map((o) => o.row)).toEqual([2]);
    expect((await look(change(INVOICE, 7, 1, "8"))).map((o) => o.row)).toEqual([7]);
  });
  it("sépare un nombre mal lu d'une case vide", async () => {
    expect(await look(change(INVOICE, 4, 1, "? 4l"))).toEqual([{ row: 4, why: "un nombre est mal lu" }]);
    expect(await look(change(INVOICE, 4, 1, ""))).toEqual([{ row: 4, why: "un nombre manque" }]);
  });
  it("suit le solde d'un relevé et ne nomme que la ligne fausse", async () => {
    expect(await look(STATEMENT)).toEqual([]);
    expect(await look(change(STATEMENT, 4, 4, "787,90"))).toEqual([{ row: 4, why: "solde 787,9, 737,9 attendu" }]);
    expect((await look(change(STATEMENT, 4, 2, "72,10"))).map((o) => o.row)).toEqual([4]);
  });
  it("accepte un relevé qui n'écrit le solde qu'une fois par jour", async () => {
    const day = (n: number): string[][] => [
      [`${n}/03`, "Achat", "10,00", "", ""],
      [`${n}/03`, "Vente", "", "30,00", `${1000 + 20 * n},00`],
      [`${n}/03`, "Frais", "5,00", "", `${995 + 20 * n},00`],
      [`${n}/03`, "Retour", "", "5,00", `${1000 + 20 * n},00`],
    ];
    expect(await look([1, 2, 3, 4, 5, 6].flatMap(day))).toEqual([]);
  });
  it("compte la remise et la TVA écrites sur la ligne", async () => {
    const sold: string[][] = [
      ["Article", "Qté", "PU", "Rem %", "TVA", "Total"],
      ["Farine", "18", "57,25", "10", "", "927,45"],
      ["Sucre", "10", "1,20", "", "", "12,00"],
      ["Beurre", "4", "7,35", "", "", "29,40"],
      ["Lait", "12", "0,95", "5 %", "", "10,83"],
      ["Sel", "2", "0,60", "", "", "1,20"],
      ["Riz", "10", "2,00", "", "5,5 %", "21,10"],
      ["Huile", "10", "8,00", "10", "20 %", "86,40"],
    ];
    expect(await look(sold)).toEqual([]);
    expect((await look(change(sold, 1, 5, "921,45"))).map((o) => o.row)).toEqual([1]);
  });
  it("compte une remise écrite en euros", async () => {
    const sold = INVOICE.map((r, i) => [...r.slice(0, 3), i === 4 ? "7,50" : "", i === 4 ? "21,90" : r[3]!]);
    expect(await look(sold)).toEqual([]);
    expect((await look(change(sold, 4, 4, "27,90"))).map((o) => o.row)).toEqual([4]);
  });
  it("suit un solde écrit une ligne sur trois", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => [
      `${i + 1}/03`,
      "Achat",
      "10,00",
      i % 3 === 2 ? `${1000 - 10 * i},00` : "",
    ]);
    expect(await look(rows)).toEqual([]);
    expect(await look(change(rows, 11, 3, "390,00"))).toEqual([{ row: 11, why: "solde 390, 890 attendu" }]);
  });
  it("ne prend pas des petits nombres qui se suivent pour un relevé", async () => {
    const flags = [0, 1, 1, 0, 1, 1, 2, 1, 2, 2, 0, 1].map((n, i) => ["Modèle", String(i % 2), String(n)]);
    expect(await look(flags)).toEqual([]);
  });
  it("se tait sans calcul établi, et hors des pages scannées", async () => {
    expect(await look(INVOICE.map(([a, b, , d]) => [a!, b!, "9,99", d!]))).toEqual([]);
    expect(await look(change(INVOICE, 4, 3, "24,40"), () => false)).toEqual([]);
  });
});
