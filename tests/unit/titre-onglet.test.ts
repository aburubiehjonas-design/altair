import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nommeurOnglet } from "@/lib/web/titre-onglet";

/** C11-158 : chaque fiche ouverte porte son nom dans l'onglet du navigateur. */
describe("titre de l'onglet", () => {
  const A = "/equipe/1736f30e-e81f-4d7b-b3c1-a843f521e3c5";
  const B = "/equipe/8537ba0e-e83f-43e8-ba8f-380b7ad7f3bb/bon";
  const doc = { title: "" };
  beforeEach(() => vi.stubGlobal("document", doc));
  afterEach(() => vi.unstubAllGlobals());
  const page = (textContent: string, titreOnglet?: string) =>
    ({ querySelector: () => ({ textContent, dataset: { titreOnglet } }) }) as unknown as ParentNode;

  it("ajoute le nom, une seule fois, et le change d'une fiche à l'autre", () => {
    doc.title = "Fiche salarié · ALTAIR";
    const nommer = nommeurOnglet();
    nommer(A, page("Lou  ESSAI"));
    nommer(A, page("Lou  ESSAI"));
    expect(doc.title).toBe("Lou ESSAI · Fiche salarié · ALTAIR");
    nommer(B, page("Alex DÉMO"));
    expect(doc.title).toBe("Alex DÉMO · Fiche salarié · ALTAIR");
  });
  it("retire le nom en quittant la fiche, même vers une page de même titre", () => {
    doc.title = "Produit · ALTAIR";
    const nommer = nommeurOnglet();
    nommer(A, page("Beurre doux"));
    nommer("/stocks/produits", page("Produits"));
    expect(doc.title).toBe("Produit · ALTAIR");
    doc.title = "Stocks · ALTAIR";
    nommer("/stocks", page("Vos stocks"));
    expect(doc.title).toBe("Stocks · ALTAIR");
  });
  it("numéro d'un bon à imprimer, nom déjà présent, nom très long, page sans titre", () => {
    const essai = (depart: string, p: ParentNode) => {
      doc.title = depart;
      nommeurOnglet()(A, p);
      return doc.title;
    };
    expect(essai("Bon de commande · ALTAIR", page("Bon de commande", "Bon de commande BC-1"))).toBe(
      "Bon de commande BC-1 · ALTAIR",
    );
    expect(essai("Groupe Dupont · ALTAIR", page("Groupe Dupont"))).toBe("Groupe Dupont · ALTAIR");
    expect(essai("Fiche · ALTAIR", page("x".repeat(200)))).toHaveLength(60 + " · Fiche · ALTAIR".length);
    expect(essai("Fiche · ALTAIR", { querySelector: () => null } as unknown as ParentNode)).toBe("Fiche · ALTAIR");
  });
});
