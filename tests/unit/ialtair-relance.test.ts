import { describe, expect, it } from "vitest";
import { calculNomme, relance, relire } from "@/lib/ialtair/relance";
import type { Bloc } from "@/lib/ialtair/reponse";

describe("relance : une question courte lue avec la réponse d'avant", () => {
  it.each([
    ["pourquoi", "pourquoi"],
    ["et pourquoi ca baisse", "pourquoi"],
    ["c est trop", "juger"],
    ["c est mieux que d habitude", "juger"],
    ["elle a augmente", "juger"],
    ["comment tu calcules ca", "formule"],
    ["tu es sur", "formule"],
    ["montre les", "meme"],
    ["laquelle est en retard", "meme"],
    ["chez qui", "meme"],
    ["dis m en plus", "meme"],
    ["pourquoi c est plus bas", "pourquoi"],
    ["c est quoi la moyenne du secteur", "juger"],
    ["ca c est ht ou ttc", "meme"],
  ])("« %s » : %s", (q, genre) => {
    expect(relance(q, ["ca"])?.genre).toBe(genre);
  });
  it.each(["combien hier", "quel est mon ca", "qui travaille demain", "pourquoi le ca baisse en novembre"])(
    "« %s » se comprend seule",
    (q) => {
      expect(relance(q, ["ca"])).toBeNull();
    },
  );
  it("comprend les suites du tour 22", () => {
    expect(relance("et les pires", ["meilleures_ventes"])).toMatchObject({ question: "produits les moins vendus" });
    expect(relance("quelles charges", ["resultat"])).toMatchObject({ sujets: ["charges"] });
    expect(relance("sans les salaires", ["charges"])).toMatchObject({ sujets: ["charges"] });
    expect(relance("le plus gros", ["achats"])).toEqual({ genre: "meme" });
    expect(relance("les boissons", ["matiere"])).toEqual({ genre: "meme" });
    expect(relance("les boissons", ["ca"])).toBeNull();
  });
  it("sans réponse avant, aucune relance", () => {
    expect(relance("pourquoi", [])).toBeNull();
  });
  it("ne touche ni un refus ni une réponse absente", () => {
    const b: Bloc = { sujet: "ca", titre: "CA", portee: null, texte: "Aucune vente.", certitude: "absente" };
    expect(relire(b, "pourquoi")).toBe(b);
    const refus: Bloc = { ...b, sujet: "refus", certitude: "sure" };
    expect(relire(refus, "formule")).toBe(refus);
  });
  it("une réponse sans chiffre calculé est relue telle quelle, et ses sources sont dites", () => {
    const b: Bloc = { sujet: "avis", titre: "Avis", portee: null, texte: "3 avis.", certitude: "sure" };
    expect(relire(b, "juger")).toBe(b);
    expect(relire({ ...b, sources: ["Google"] }, "formule").texte).toContain("Google");
  });
});

describe("calculNomme", () => {
  it("retrouve le chiffre à expliquer", () => {
    for (const [q, sujet] of [
      ["comment tu calcules le resultat", "le resultat"],
      ["comment est calculee la marge", "la marge"],
      ["explique moi comment est calcule le resultat", "le resultat"],
      ["comment tu fais le calcul du ticket moyen", "ticket moyen"],
    ])
      expect(calculNomme(q!), q).toBe(sujet);
  });
  it("laisse la suite sans sujet et le prix de vente", () => {
    for (const q of [
      "comment tu calcules",
      "comment tu calcules ca",
      "comment tu calcules ce chiffre",
      "comment on calcule le prix de vente",
    ])
      expect(calculNomme(q), q).toBeNull();
  });
});

describe("suites après un résultat ou un seuil (tour 24)", () => {
  it("impôt et couverts par jour", () => {
    expect(relance("sans les impots", ["resultat"])).toEqual({ genre: "meme" });
    expect(relance("apres impot", ["resultat"])).toMatchObject({ question: "benefice apres impot" });
    expect(relance("par jour", ["seuil"])).toMatchObject({ sujets: ["seuil"] });
    expect(relance("sans les impots", ["ca"])).toBeNull();
  });
});
