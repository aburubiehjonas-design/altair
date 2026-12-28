import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  MATCH_THRESHOLD,
  knownUnit,
  labelIndex,
  labelMatcher,
  labelSimilarity,
  toStock,
} from "@/lib/finance/document-match";
import { parseProductLine } from "@/lib/ocr/delivery-note-text";

describe("C03-389 : abréviations des grossistes", () => {
  it.each([
    ["Tomates grappe", "TOM GRAPPE CAT1 FR 5KG"],
    ["Pommes de terre Agata", "PDT AGATA 10KG"],
    ["Crème liquide 35%", "CREME LIQ 35% UHT 1L"],
    ["Huile d'olive vierge extra", "HLE OLIVE VIERGE EXT 5L"],
    ["Beurre doux", "BEURRE DX 250G"],
    ["Champignons de Paris", "CHAMP PARIS PIED COUPE"],
    ["Jambon blanc", "JBON BLANC DD"],
    ["Poulet blanc", "POULET BLANC LABEL ROUGE"],
    ["Lait demi-écrémé", "LAIT 1/2 ECREME UHT"],
    ["Lait demi-écrémé", "LAIT 1/2 ECR UHT 1L"],
    ["Beurre demi-sel", "BEURRE 1/2 SEL 250G"],
    ["Beurre 82%", "BEURRE DOUX 82,0%"],
    ["Crème liquide 35 %", "CREME LIQUIDE 35,1% MG"],
    ["Pain sans gluten", "PAIN S/GLUTEN"],
    ["Ice tea sans sucres", "ICE TEA SS SUCRES"],
    ["Bière sans alcool", "BIERE S/ALCOOL"],
    ["Champagne brut", "CHAMP BRUT 75CL"],
    ["Gin sans alcool", "GIN 0,0"],
    ["Jus d'orange 100%", "JUS ORANGE 100% PUR JUS"],
    ["Fromage blanc 0%", "FROMAGE BLANC 0,0% MG"],
  ])("%s = %s", (a, b) => expect(labelSimilarity(a, b)).toBeGreaterThanOrEqual(MATCH_THRESHOLD));
});

describe("C03-390 : un produit remplacé n'est pas pris pour le bon", () => {
  const pairs = [
    ["Crème liquide 35%", "CREME LIQUIDE 15%"],
    ["Coca-Cola 33cl", "COCA COLA ZERO 33CL"],
    ["Vin rouge maison", "VIN BLANC MAISON"],
    ["Chocolat noir 70 %", "CHOCOLAT NOIR 55%"],
    ["Filet de bœuf", "FAUX FILET BOEUF"],
    ["Beurre doux", "BEURRE 1/2 SEL"],
    ["Lait écrémé", "LAIT 1/2 ECREME"],
    ["Lait entier", "LAIT 1/2 ECREME"],
    ["Pain de mie", "PAIN MIE S/GLUTEN"],
    ["Champignons de Paris", "CHAMP BRUT PARIS 75CL"],
    ["Beurre doux plaquette Bridel", "BEURRE DEMI SEL PLAQUETTE BRIDEL"],
  ] as const;
  it.each(pairs)("%s ≠ %s", (a, b) => {
    expect(labelSimilarity(a, b)).toBeLessThan(MATCH_THRESHOLD);
    expect(labelIndex([a])(b, MATCH_THRESHOLD)).toEqual([]);
    expect(labelMatcher([{ name: a }])(b)!.score).toBeLessThan(MATCH_THRESHOLD);
  });
  it("le bon produit l'emporte sur son voisin", () => {
    const items = [{ name: "Coca-Cola 33cl" }, { name: "Coca-Cola Zéro 33cl" }];
    expect(labelMatcher(items)("COCA COLA ZERO SLIM 33CL")!.item).toBe(items[1]);
    expect(labelMatcher(items)("COCA COLA SLIM 33CL")!.item).toBe(items[0]);
  });
  it("un détail écrit d'un seul côté ne sépare pas", () =>
    expect(labelSimilarity("Crème liquide", "CREME LIQUIDE 35%")).toBe(1));
});

describe("C03-391 : contenants abrégés et remises sur un bon de livraison", () => {
  it.each([
    ["COCA COLA 33CL 4 CAR 14,40 57,60", "carton"],
    ["HUILE TOURNESOL 10L 2 BID 17,50 35,00", "bidon"],
    ["FRAISES 250G 6 BQ 2,50 15,00", "barquette"],
  ])("%s : %s", (raw, unit) => expect(knownUnit(parseProductLine(raw)!.unit)).toBe(unit));
  it("4 cartons de 24 livrés sur 5 commandés : 96 unités, pas 4", () =>
    expect(toStock({ unit: "bouteille", packSize: "24", quantity: "120" }, new D(4), "CAR").q!.toFixed()).toBe("96"));
  it.each(["Remise fidélité -12,00", "RISTOURNE 5,00"])("%s n'est pas un produit", (raw) =>
    expect(parseProductLine(raw)).toBeNull(),
  );
});
