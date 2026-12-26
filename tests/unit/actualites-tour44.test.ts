import { describe, expect, it } from "vitest";
import { aLieu, chezLieu, deLieu, displayName } from "@/lib/format/lieu";
import { photoSubject, templateDraft, type PostFacts } from "@/lib/google-posts/rules";
import { buildReplyDraft, defaultSignature } from "@/lib/reputation/rules";

/** Google, tour 44 (C21-152 à C21-154) : ce qu'ALTAIR écrit seul au nom du restaurant est du français correct. */
const post = (f: PostFacts, name = "La Table de Marie", city = "Paris") =>
  templateDraft(f, { name, city, today: "2027-01-05", style: "brasserie" }).summary;
const photo = (title: string): PostFacts => ({ source: "photo", key: "k", title, mediaId: "m" });

describe("nom du restaurant et ville", () => {
  it.each([
    ["Chez Paul", "chez Paul", "chez Paul"],
    ["Au Pied de Cochon", "au Pied de Cochon", "au Pied de Cochon"],
    ["À la Bonne Franquette", "à la Bonne Franquette", "à la Bonne Franquette"],
    ["Le Patio", "au Patio", "au Patio"],
    ["Allard", "chez Allard", "à Allard"],
    ["Auberge du Lac", "chez Auberge du Lac", "à Auberge du Lac"],
  ])("%s", (nom, chez, a) => {
    expect(chezLieu(nom)).toBe(chez);
    expect(aLieu(nom)).toBe(a);
  });
  it("les actualités ne disent plus « chez Chez » ni « à Le Havre »", () => {
    expect(post(photo("Burger maison"), "Chez Paul", "Le Havre")).toContain("chez Paul, votre brasserie au Havre");
    expect(post(photo("Burger maison"), "Le Patio", "Les Ulis")).toContain("au Patio, votre brasserie aux Ulis");
    expect(post(photo("Burger maison"), "La Table", "La Rochelle")).toContain("à La Rochelle");
  });
  it("un nom en capitales est écrit normalement dans les réponses, un sigle reste tel quel", () => {
    expect(displayName("KFC")).toBe("KFC");
    expect(displayName("LES HALLES")).toBe("Les Halles");
    expect(deLieu(displayName("LE SOLEIL D'OR"))).toBe("du Soleil d'Or");
    expect(defaultSignature("LE SOLEIL D'OR", "fr")).toBe("L'équipe du Soleil d'Or");
    const { text } = buildReplyDraft(
      { rating: 5, author: null, text: "Très bon" },
      {
        establishment: "LE SOLEIL D'OR",
        signature: "Marie",
        action: "remercier",
        template: null,
        tone: "sobre",
        language: "fr",
        forbiddenWords: [],
      },
    );
    expect(text).toContain("À bientôt au Soleil d'Or.");
  });
});

describe("textes des actualités", () => {
  it("fermeture : pas d'accord faux (« La Table sera fermé »)", () => {
    const s = post({ source: "horaires", key: "k", day: "2027-01-10", until: "2027-01-12", closed: true });
    expect(s).toContain("fermeture exceptionnelle du dimanche 10 janvier au mardi 12 janvier chez La Table de Marie.");
    expect(s).not.toMatch(/fermé(?!e)/);
  });
  it("une photo de l'équipe ou de la salle n'invite pas à « goûter »", () => {
    for (const key of ["a", "b", "c", "d"])
      for (const t of ["Notre équipe", "Terrasse en été"])
        expect(post({ source: "photo", key, title: t, mediaId: "m" })).not.toMatch(/goûter|tenter/);
  });
  it("titre d'événement avec un point d'exclamation, une seule formule", () => {
    const s = post({
      source: "evenement",
      key: "k",
      title: "Soirée jazz !",
      when: "le vendredi 8 janvier",
      description: null,
      visualId: null,
    });
    expect(s).toContain("🎉 Soirée jazz : le vendredi 8 janvier chez");
    const menu = (offers: string[]) =>
      post({ source: "menu_du_jour", key: "k", day: "2027-01-05", dishes: ["parmentier"], offers, visualId: null });
    expect(menu(["Midi (18 €)"])).toContain("💶 Formule : Midi");
    expect(menu(["Midi", "Soir"])).toContain("💶 Formules : Midi et Soir");
  });
  it("le nom du fichier ne paraît pas autour du sujet de la photo", () => {
    expect(photoSubject("IMG 2034 burger.jpg")).toBe("burger");
    expect(photoSubject("20270105 terrasse")).toBe("terrasse");
    expect(photoSubject("tarte-aux-pommes-final2.png")).toBe("tarte aux pommes");
    expect(photoSubject("IMG_1234")).toBeNull();
    expect(photoSubject("Hot-dog maison")).toBe("Hot-dog maison");
    expect(photoSubject("Pot-au-feu")).toBe("Pot-au-feu");
  });
});
