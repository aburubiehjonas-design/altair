import { describe, expect, it } from "vitest";
import { trouve, trouveMots } from "@/lib/format/sans-accent";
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
    for (const q of ["vim", "laie", "cavx", "12345", "chocolat", "", "  "]) expect(close(q)).toEqual([]);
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

describe("recherche fabriquée très longue (C13-213)", () => {
  const mots = ["tomate", "mozzarella", "farine", "saumon", "courgette", "parmesan", "vinaigre", "champignon"];
  const catalogue = Array.from({ length: 10_000 }, (_, i) => `${mots[i % 8]} ${mots[(i * 7) % 8]} bio ${i}`);
  const longue = "mozarelo parmezon champognin courjette ".repeat(300);
  it("ne bloque pas le serveur sur un gros catalogue", () => {
    const debut = performance.now();
    closeNames(catalogue, longue);
    for (const nom of catalogue) {
      searchRank(nom, "frais", longue);
      trouveMots(nom, longue);
      trouve(nom, longue);
    }
    // Près d'une minute avant la limite, moins de 0,2 s après.
    expect(performance.now() - debut).toBeLessThan(3_000);
  });
  it("huit mots tapés trouvent toujours leur produit", () => {
    const nom = "Filet de saumon fumé Écosse tranché main sous vide";
    expect(searchRank(nom, null, "filet saumon fume ecosse tranche main sous vide")).toBe(1);
    expect(trouveMots(nom, "vide sous main tranché Écosse fumé saumon filet")).toBe(true);
  });
});

describe("noms lus une seule fois (C10-181)", () => {
  it("même réponse à la relecture, et un nom n'emprunte pas celle d'un autre", () => {
    for (let i = 0; i < 2; i++) {
      expect(searchRank("Tomates cerises", "Fruits et légumes", "tomate")).toBe(0);
      expect(searchRank("Tomates cerises", "Fruits et légumes", "legume")).toBe(1);
      expect(searchRank("Tomates cerises", null, "legume")).toBeNull();
      expect(searchRank("constructor", "__proto__", "const")).toBe(0);
      expect(searchRank("Saint-Jacques", null, "st jac")).toBe(1);
    }
  });
  it("garde ses réponses quand il passe plus de noms qu'il n'en retient", () => {
    expect(searchRank("Beurre doux", null, "beu")).toBe(0);
    for (let i = 0; i < 21_000; i++) searchRank(`Article ${i}`, null, "beu");
    expect(searchRank("Beurre doux", null, "beu")).toBe(0);
    expect(searchRank("Article 5", null, "beu")).toBeNull();
  });
});
