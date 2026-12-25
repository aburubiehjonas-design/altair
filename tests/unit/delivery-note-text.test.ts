import { describe, expect, it } from "vitest";
import {
  mergeReadings,
  parseDeliveryNoteText,
  parseProductLine,
  readEnough,
  readQuality,
  withoutLostComma,
} from "@/lib/ocr/delivery-note-text";
import { labelSimilarity } from "@/lib/finance";

// Texte réellement produit par Tesseract 5 (fra+eng, --psm 6) sur une photo de bon de livraison inclinée et bruitée.
const OCR_PHOTO = `Crèmerie Martin
12 rue des Halles 75001 Paris - SIRET 123 456 789 00012
BON DE LIVRAISON N° BL-2026-0457
Date : 28/11/2026 Client : Le Soleil d'Or
Réf.         Désignation                          Qté      Unité     PU HT        Montant HT
BEUS2          Beurre doux AOP 82%                           5            kg            8,40               42,00
LAIOOL          Lait entier UHT                                      24           L              1,10                26,40
OEU30         Oeufs plein air                                 90          pce         0,25              22,50
CRE35           Crème fraiche 35%                                3             L              4,80                14,40
Total HT 105,30
TVA5,5% 5,79
Total TTC 111,09`;

describe("Lecture par règles du texte d'un bon de livraison", () => {
  it("en-tête et lignes d'un BL photographié : référence, libellé (avec « 82% »), quantité, unité, prix et montant cohérents", () => {
    const r = parseDeliveryNoteText(OCR_PHOTO, ["Beurre doux", "Lait entier", "Œufs", "Crème fraîche 35 %"]);
    expect([r.number, r.date, r.supplierName]).toEqual(["BL-2026-0457", "2026-11-28", "Crèmerie Martin"]);
    expect(r.lines.map((l) => [l.reference, l.label, l.quantity, l.unit, l.unitPriceHt, l.lineHt])).toEqual([
      ["BEUS2", "Beurre doux AOP 82%", "5", "kg", "8.4", "42"],
      ["LAIOOL", "Lait entier UHT", "24", "L", "1.1", "26.4"],
      ["OEU30", "Oeufs plein air", "90", "pce", "0.25", "22.5"],
      ["CRE35", "Crème fraiche 35%", "3", "L", "4.8", "14.4"],
    ]);
  });

  it("totaux, TVA, en-têtes et mentions légales écartés", () => {
    for (const l of [
      "Total HT 105,30",
      "TVA5,5% 5,79",
      "Total TTC 111,09",
      "Réf. Désignation Qté Unité PU HT Montant HT",
      "SIRET 123 456 789 00012",
      "Frais de port 15,00",
    ])
      expect(parseProductLine(l)).toBeNull();
  });

  it("colonnes dans un autre ordre, milliers, montant seul, quantité seule", () => {
    expect(parseProductLine("Huile tournesol 20 L x 2,15 = 43,00")).toMatchObject({
      quantity: "20",
      unit: "L",
      unitPriceHt: "2.15",
      lineHt: "43",
    });
    expect(parseProductLine("Farine T55 1 000 kg 1,05 1 050,00")).toMatchObject({
      label: "Farine T55",
      quantity: "1000",
      unit: "kg",
      unitPriceHt: "1.05",
      lineHt: "1050",
    });
    expect(parseProductLine("Saumon frais 3,5 kg 87,15")).toMatchObject({
      quantity: "3.5",
      unit: "kg",
      unitPriceHt: null,
      lineHt: "87.15",
    });
    expect(parseProductLine("Persil plat 2 bottes")).toMatchObject({
      quantity: "2",
      unit: "bottes",
      unitPriceHt: null,
      lineHt: null,
    });
  });

  it("produits attendus : le bruit sans prix cohérent n'est pas pris pour un produit en plus", () => {
    const r = parseDeliveryNoteText("Livré par Jean 2 palettes\nBeurre doux 5 kg\nTomates grappe 10 kg 2,90 29,00", [
      "Beurre doux",
    ]);
    expect(r.lines.map((l) => l.label)).toEqual(["Beurre doux", "Tomates grappe"]);
  });

  it("ligature Œ : « Œufs » reconnu dans « Oeufs plein air »", () => {
    expect(labelSimilarity("Œufs", "Oeufs plein air")).toBeGreaterThan(0.6);
  });
});

// Audit 360° Achats, tour 15 : lignes réellement produites par Tesseract 5 sur des bons fictifs de sept mises en page.
describe("Mises en page courantes des bons (tour 15)", () => {
  const row = (l: string) => {
    const p = parseProductLine(l);
    return p && [p.label, p.quantity, p.unit, p.unitPriceHt, p.lineHt];
  };

  it("quantité et prix dans deux colonnes voisines : 2 fûts à 128 €, pas 2 128 fûts (C03-151)", () => {
    expect(row("LEF30      Leffe blonde fût 30L        2          128,00         256,00")).toEqual([
      "Leffe blonde fût 30L",
      "2",
      null,
      "128",
      "256",
    ]);
    expect(row("Farine T55   1 000 kg   1,05   1 050,00")).toEqual(["Farine T55", "1000", "kg", "1.05", "1050"]);
  });

  it("commandé et livré sans prix : « 1L   24   24 » n'est pas 1 L à 24 € (C03-152)", () => {
    expect(row("LAIO1     Lait demi-écrémé 1L        24        24        pce")).toEqual([
      "Lait demi-écrémé 1L",
      "24",
      "pce",
      null,
      null,
    ]);
    expect(row("BEU25     Beurre doux plaque 250g    20        16        pce")).toEqual([
      "Beurre doux plaque 250g",
      "16",
      "pce",
      null,
      null,
    ]);
  });

  it("remise imprimée avant le montant : prix net (C03-153)", () => {
    expect(row("COC33   Coca-Cola 33cl VP    x24     5     14,40      10%      64,80")).toEqual([
      "Coca-Cola 33cl VP x24",
      "5",
      null,
      "12.96",
      "64.8",
    ]);
  });

  it("milliers au prix et au montant, quantité en tête mal lue ou perdue (C03-154)", () => {
    expect(row("2     CT     Gobelets carton 25cl x1000      1 021,00      2 042,00")).toEqual([
      "Gobelets carton 25cl x1000",
      "2",
      "CT",
      "1021",
      "2042",
    ]);
    expect(row("4)     U     Bidon liquide vaisselle 5L     14,90      14,90")).toEqual([
      "Bidon liquide vaisselle 5L",
      "1",
      "U",
      "14.9",
      "14.9",
    ]);
    expect(row("3439495007851    FARINE T55 SAC 25KG 17,90      71,60     B")).toEqual([
      "FARINE T55 SAC 25KG",
      "4",
      null,
      "17.9",
      "71.6",
    ]);
  });

  it("lot et date limite ne sont ni quantité ni prix", () => {
    expect(row("V1021   Bavette d'aloyau   L26357A   04/01/2027   6   8,450   16,90   142,81")).toEqual([
      "Bavette d'aloyau L26357A",
      "8.45",
      null,
      "16.9",
      "142.81",
    ]);
  });

  it("quantité perdue sur un bon avec des prix : à vérifier, jamais un montant pris pour une quantité (C03-155)", () => {
    const names = ["Huile tournesol", "Farine T55"];
    const r = parseDeliveryNoteText(
      "HUILE TOURNESOL 5L 56,94          B\nFARINE T55 SAC 25KG     4     17,90     71,60",
      names,
    );
    expect(r.lines.map((l) => [l.quantity, l.unitPriceHt, l.lineHt])).toEqual([
      [null, null, "56.94"],
      ["4", "17.9", "71.6"],
    ]);
    expect(readQuality(r, names)).toBe(2);
  });

  it("millésime ou calibre dans le nom : jamais la quantité (C03-157)", () => {
    expect(row("CH2022    Chablis 2022 Domaine Roy     12        79,20")!.slice(0, 2)).toEqual([
      "Chablis 2022 Domaine Roy",
      "12",
    ]);
    expect(row("Crevettes roses 40/60       3,0        24,80")!.slice(0, 2)).toEqual(["Crevettes roses 40/60", "3"]);
  });

  it("l'en-tête dit ce que valent les colonnes : prix unitaire seul, commandé puis livré (C03-158)", () => {
    const read = (t: string, names: string[]) =>
      parseDeliveryNoteText(t, names).lines.map((l) => [l.quantity, l.unitPriceHt, l.lineHt]);
    expect(
      read("Désignation    Quantité    Prix\nBaguette tradition      40       0,95", ["Baguette tradition"]),
    ).toEqual([["40", "0.95", null]]);
    expect(read("Désignation   Cdé   Livré\nBeurre doux plaque     20      16", ["Beurre doux"])).toEqual([
      ["16", null, null],
    ]);
    expect(read("Libellé   Colis   PCB   Total UV\nYaourt nature     3     24     72", ["Yaourt nature"])).toEqual([
      ["72", null, null],
    ]);
  });

  it("une lettre mal lue est corrigée d'après la commande, sans inventer de produit", () => {
    const label = (t: string, names: string[]) => parseDeliveryNoteText(t, names).lines.map((l) => l.label);
    expect(label("Cétes rosé    24     6,40    153,60", ["Côtes rosé"])).toEqual(["cotes rosé"]);
    expect(label("l     3439495007851    FARINE TSS SAC    4    17,90    71,60", ["Farine T55"])).toEqual([
      "FARINE t55 SAC",
    ]);
    expect(label("Pommes gala    4    2,00    8,00", ["Poires conférence"])).toEqual(["Pommes gala"]);
  });

  it("le nom du fournisseur n'est jamais une ligne de TVA ou de total", () => {
    expect(parseDeliveryNoteText("TVA 5,5 % : 28,18 €\nTotal HT\nMaison Durand").supplierName).toBe("Maison Durand");
  });
});

describe("virgule perdue à la lecture d'un bon (appli Commande, tour 75)", () => {
  const read = (l: string) => {
    const r = parseProductLine(l);
    return r && [r.quantity, r.unitPriceHt, r.lineHt];
  };
  it("le montant de la ligne rend la quantité au poids ou au litre", () => {
    expect(read("Tomate grappe  25 kg  1,50  3,75")).toEqual(["2.5", "1.5", "3.75"]);
    expect(read("Tomate grappe  1125 kg  8,00  9,00")).toEqual(["1.125", "8", "9"]);
    expect(read("Tomate grappe  1.250 kg  8,00  10,00")).toEqual(["1.25", "8", "10"]);
    expect(read("Huile  10.000 L  4,00  40,00")).toEqual(["10", "4", "40"]);
  });
  it("ne touche ni un vrai compte, ni une contenance, ni une ligne juste", () => {
    expect(read("Gobelets  250 pièces  4,50  11,25")![0]).toBe("250");
    const keg = parseProductLine("Biere fut 30 L  128,00  384,00")!;
    expect([keg.quantity, keg.unit]).not.toEqual(["3", "L"]);
    expect(read("Poivre moulu  105 g  35,00  3,68")![0]).toBe("105");
    expect(read("Tomate grappe  25 kg  1,50  37,50")).toEqual(["25", "1.5", "37.5"]);
  });
  it("le prix net d'une remise n'est pas relu en milliers", () => {
    expect(read("Citron jaune  8 kg  1,25  10 %  9,00")).toEqual(["8", "1.125", "9"]);
  });
});

describe("plusieurs lectures du même bon (appli Commande, tour 76)", () => {
  const names = ["Tomate grappe", "Salade batavia", "Beurre doux"];
  const read = (t: string) => parseDeliveryNoteText(t, names);
  it("se complètent : ligne absente ajoutée, ligne incomplète remplacée par celle qui se prouve", () => {
    const a = read("Tomate grappe  5 kg  2,90  14,50\nSalade batavia  95  11,40");
    const b = read(
      "BL-778\nBon de livraison n° BL-778\nSalade batavia  12 pce  0,95  11,40\nBeurre doux  20 pce  2,15  43,00",
    );
    const m = mergeReadings([a, b], names);
    expect(m.lines.map((l) => [l.label, l.quantity]).sort()).toEqual([
      ["Beurre doux", "20"],
      ["Salade batavia", "12"],
      ["Tomate grappe", "5"],
    ]);
    expect(m.number).toBe("BL-778");
  });
  it("ne remplacent pas une ligne prouvée et gardent deux livraisons du même produit", () => {
    const a = read("Tomate grappe  5 kg  2,90  14,50\nTomate grappe  3 kg  2,90  8,70");
    const b = read("Tomate grappe  5 kg  2,90  14,50");
    expect(mergeReadings([b, a], names).lines.map((l) => l.quantity)).toEqual(["5", "3"]);
    expect(mergeReadings([], names).lines).toEqual([]);
  });
  it("un poids à trois décimales au bout de la ligne n'est pas un montant", () => {
    const l = parseProductLine("Tomate grappe cat 1  5,000  5,000 kg")!;
    expect([l.quantity, l.unitPriceHt]).toEqual(["5", null]);
    expect(parseProductLine("Tomate grappe cat 1  5,000  5000 kg")!.unitPriceHt).toBeNull();
  });
  it("« 3250 kg » pour 3,250 kg commandés, sans montant : à vérifier ; une ligne prouvée ou un vrai compte restent", () => {
    const check = (t: string, quantity: string) =>
      withoutLostComma(read(t), [{ name: "Tomate grappe", quantity }]).lines[0]!.quantity;
    expect(check("Tomate grappe  3250 kg", "3.25")).toBeNull();
    expect(check("Tomate grappe  10 kg  2,90  29,00", "1")).toBe("10");
    expect(check("Tomate grappe  20 pce", "2")).toBe("20");
    expect(check("Tomate grappe  4 kg", "3.25")).toBe("4");
  });
  it("bon sans prix : l'accord de deux lectures l'emporte, trois quantités différentes restent à vérifier", () => {
    const n = (q: string) => read(`Tomate grappe  ${q} kg\nSalade batavia  12 pce`);
    const q = (...l: string[]) => mergeReadings(l.map(n), names).lines.map((x) => x.quantity);
    expect(q("7", "4", "4")).toEqual(["4", "12"]);
    expect(q("7", "4", "9")).toEqual([null, "12"]);
    expect(readEnough([n("4")], names, 2)).toBe(false);
    expect(readEnough([n("4"), n("4")], names, 2)).toBe(true);
    expect(readEnough([n("4"), n("7")], names, 2)).toBe(false);
  });
  it("poids sans unité lue : celle du produit commandé compte", () => {
    const l = read("Tomate grappe  3250");
    const check = (unit: string) => withoutLostComma(l, [{ name: "Tomate grappe", unit, quantity: "3.25" }]).lines[0]!;
    expect([check("kg").quantity, check("pièce").quantity]).toEqual([null, "3250"]);
  });
});
