import { describe, expect, it } from "vitest";
import { closeNames, searchRank } from "@/lib/purchasing/product-search";

describe("recherche de produits au fil de la frappe (v0.420)", () => {
  it("garde seulement les mots qui commencent par la saisie", () => {
    expect(searchRank("Beurre doux", null, "b")).toBe(0);
    expect(searchRank("Eau San Benedetto gazeuse 50clx20", null, "b")).toBe(1);
    expect(searchRank("Tomate", null, "b")).toBeNull();
    expect(searchRank("Cabillaud", null, "b")).toBeNull(); // b au milieu d'un mot : retiré
  });
  it("plusieurs mots, accents et majuscules ignorés, famille comprise", () => {
    expect(searchRank("Eau San Benedetto gazeuse", null, "eau GA")).toBe(1);
    expect(searchRank("Crème fraîche", null, "creme fr")).toBe(0);
    expect(searchRank("Saumon", "Poissons", "pois")).toBe(1);
    expect(searchRank("Eau plate", null, "eau ga")).toBeNull();
  });
  it("saisie vide : tout reste", () => {
    expect(searchRank("Tomate", null, "  ")).toBe(0);
  });
});

describe("noms les plus proches quand rien n'est trouvé (C03-301)", () => {
  const names = [
    "Mozzarella râpée",
    "Parmesan 24 mois",
    "Haricots verts",
    "Lait entier",
    "Raie",
    "Vin blanc",
    "豆腐 Tofu",
  ];
  const close = (q: string) => [...(closeNames(names, q) ?? [])];
  it("retrouve un nom tapé avec une faute, même en cours de frappe", () => {
    expect(close("mozarella")).toEqual(["Mozzarella râpée"]);
    expect(close("mozare")).toEqual(["Mozzarella râpée"]);
    expect(close("parmezan")).toEqual(["Parmesan 24 mois"]);
    expect(close("aricot vert")).toEqual(["Haricots verts"]);
    expect(close("Mozarela rapée")).toEqual(["Mozzarella râpée"]);
  });
  it("ne propose rien pour un mot court, un numéro, un mot inconnu ou rien", () => {
    for (const q of ["vim", "12345", "chocolat", "", "  "]) expect(close(q)).toEqual([]);
    expect(close("laie")).toEqual(["Lait entier"]); // « Raie » n'a pas la même première lettre
  });
  it("cherche aussi en chinois, sans tout laisser à l'écran", () => {
    expect(searchRank("Tomate", null, "豆腐")).toBeNull();
    expect(searchRank("麻婆豆腐", null, "豆腐")).toBe(1);
    expect(searchRank("豆腐 Tofu", null, "豆腐")).toBe(0);
  });
  it("reste rapide sur 2 000 produits", () => {
    const many = Array.from({ length: 2000 }, (_, i) => `Produit numero ${i} de la carte du restaurant`);
    const t = performance.now();
    closeNames(many, "mozarella rapee");
    expect(performance.now() - t).toBeLessThan(500);
  });
});
