import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { descriptionRows, MORE, pricedLikeArticle } from "@/lib/pdf-engine/finance-check-commun";

const FOOT = "Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00";
const check = (rows: string) => checkFinancialText(`Facture\n${rows}\n${FOOT}`);

describe("Tour 133 : noms et descriptions d'articles", () => {
  it("« Saumon frais » est un article, pas des frais : une ligne fausse est vue", () => {
    expect(check("Saumon frais 3 20,00 60,00\nRiz 2 20,00 40,00").verdict).toBe("ok");
    expect(check("Saumon frais 3 19,00 60,00\nRiz 2 20,00 40,00").verdict).toBe("a_verifier");
    expect(check("Emballage burger 100 0,50 60,00\nRiz 2 20,00 40,00").verdict).toBe("a_verifier");
  });
  it("les vrais frais restent des frais", () => {
    for (const label of [
      "Frais de port",
      "Frais",
      "Charge : FRAIS bancaires",
      "Autres frais",
      "12 Frais de dossier",
      "Port",
      "Livraison",
    ]) {
      expect(MORE.test(label)).toBe(true);
      expect(check(`Farine 2 20,00 40,00\nRiz 2 20,00 40,00\n${label} 20,00`).verdict).toBe("ok");
    }
    expect(["Fromage frais", "Port-Salut", "Porto"].map((x) => MORE.test(x))).toEqual([false, false, false]);
    expect(pricedLikeArticle("Frais de port 15,00 20 % 3,00 18,00")).toBe(false);
  });
  it("une description toute en nombres entiers n'est pas un article", () => {
    const note = "Origine France, catégorie 1, calibre 56/78";
    expect(check(`Tomate 3 20,00 60,00\n${note}\nRiz 2 20,00 40,00`).verdict).toBe("ok");
    expect(check(`Tomate 3 19,00 60,00\n${note}\nRiz 2 20,00 40,00`).verdict).toBe("a_verifier");
  });
  it("une facture en euros entiers est lue en entier", () => {
    expect(descriptionRows(["Pose 2 30 60", "Peinture 3 20 40", "Riz 2 20,00 40,00"]).size).toBe(0);
    expect(descriptionRows(["Pose 2 31 60", "Peinture 3 21 40"]).size).toBe(0);
    expect(check("Pose 2 30 60\nPeinture 3 20 40").verdict).not.toBe("ok");
  });
});
