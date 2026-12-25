import { describe, expect, it } from "vitest";
import { guessVat } from "@/lib/purchasing/import-vat";
import { guessProductSheet } from "@/lib/purchasing/product-images";

const RAYONS: Record<string, string> = {
  "Fruits et légumes":
    "Navet rond, Panais, Betterave cuite, Radis botte, Cresson, Potimarron, Butternut, Pleurote, Prune, Figue, Grenade, Coing, Rhubarbe, Datte medjool, Litchi, Fruit de la passion, Julienne de carottes",
  "Viandes et volailles": "Jarret arrière, Gîte, Macreuse, Rumsteck, Osso bucco, Gésier, Chevreuil, Faisan",
  Charcuterie: "Boudin noir, Andouillette",
  "Poissons et fruits de mer":
    "Filet de bar, Filet de sandre, Aile de raie, Limande, Anguille fumée, Surimi, Oursin, Filet de julienne",
  Crèmerie: "Faisselle, Petit suisse, Bleu d'Auvergne, Fourme d'Ambert, Munster, Chantilly",
  Épicerie:
    "Cassonade, Sucre glace, Maïzena, Pignon de pin, Graines de courge, Nuoc mam, Câpres, Tofu, Wasabi, Fond de veau",
  Boulangerie: "Tortilla, Feuille de brick",
};

describe("produits courants d'une mercuriale (C03-252)", () => {
  for (const [rayon, noms] of Object.entries(RAYONS))
    it(`${rayon} : famille et TVA à 5,5 % sans rien choisir`, () => {
      for (const name of noms.split(", ")) {
        expect(guessProductSheet(name).family, name).toBe(rayon);
        expect(guessVat({ name }), name).toBe("0.0550");
      }
    });
  it("spiritueux connus par leur marque : 20 %", () => {
    for (const name of ["Jack Daniel's 70cl", "Jack Daniels", "Absolut 1L", "Havana Club 3 ans", "Vieille prune"])
      expect(guessVat({ name }), name).toBe("0.2000");
  });
  it("une couleur ou un parfum ne fait pas un aliment", () => {
    for (const name of [
      "Éponge raie",
      "Nappe figue",
      "Bougie grenade",
      "Set de table courge",
      "Serviette prune",
      "Gel douche figue",
    ]) {
      expect(guessProductSheet(name).category, name).not.toBe("food");
      expect(guessVat({ name }), name).toBe("0.2000");
    }
  });
  it("un nom ambigu reste à choisir", () => {
    expect(guessVat({ name: "Blanquette" })).toBeNull();
    expect(guessVat({ name: "Article ZK 88" })).toBeNull();
  });
});
