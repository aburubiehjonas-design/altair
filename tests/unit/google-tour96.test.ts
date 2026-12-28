import { describe, expect, it } from "vitest";
import { placerNom, unSeulPoint } from "@/lib/format/lieu";
import { type EstablishmentInfo, photoSubject, templateDraft } from "@/lib/google-posts/rules";
import { adaptCampaignText } from "@/lib/marketing/campaign";
import { buildReplyDraft, DEFAULT_LEVELS, TONES } from "@/lib/reputation/rules";
import { ideaCaption } from "@/lib/social/insights";

/** Tour 96 : textes publics quand le nom ou les saisies finissent par un point. */
const info = (name: string): EstablishmentInfo => ({
  name,
  city: "Paris",
  postalCode: "75011",
  today: "2027-03-10",
});
const menu = (dishes: string[], offers: string[]) =>
  templateDraft(
    { source: "menu_du_jour", key: "m", day: "2027-03-10", dishes, offers, visualId: null },
    info("Le Zinc"),
  ).summary;

describe("C21-253 : nom de restaurant qui finit par un point", () => {
  it.each(["Café & Co.", "Maison M.", "MAISON M.", "Chez Paul & Co."])("réponses aux avis : %s", (establishment) => {
    for (const { code: tone } of TONES)
      for (const language of ["fr", "en", "it", "de"] as const)
        for (const rating of [1, 2, 3, 4, 5] as const) {
          const { text } = buildReplyDraft(
            { rating, author: "Léa", text: "Très bon" },
            {
              establishment,
              signature: "L'équipe",
              action: DEFAULT_LEVELS[rating],
              template: null,
              tone,
              language,
              forbiddenWords: [],
            },
          );
          expect(text).not.toMatch(/\.\./);
        }
  });
  it("modèle du restaurant, actualité, campagne et réseaux sociaux", () => {
    expect(placerNom("Merci d'être venu à {etablissement}. À bientôt.", "{etablissement}", "Café & Co.")).toBe(
      "Merci d'être venu à Café & Co. À bientôt.",
    );
    expect(adaptCampaignText("Rendez-vous chez {etablissement}.", { name: "Maison M.", city: null })).toBe(
      "Rendez-vous chez Maison M.",
    );
    expect(
      templateDraft({ source: "horaires", key: "h", day: "2027-03-12", closed: true }, info("Café & Co.")).summary,
    ).toContain("chez Café & Co.\n");
    expect(ideaCaption({ kind: "moment", hint: "C'est la fête." }, "Café & Co.")).toBe(
      "C'est la fête.\nRéservez votre table à Café & Co.",
    );
  });
  it("les autres textes ne changent pas", () => {
    expect(unSeulPoint("À bientôt à Café & Co... enfin.", "Café & Co.")).toBe("À bientôt à Café & Co... enfin.");
    expect(unSeulPoint("À bientôt au Zinc.", "Le Zinc")).toBe("À bientôt au Zinc.");
    expect(unSeulPoint("À bientôt chez Pizza!.", "Pizza!")).toBe("À bientôt chez Pizza!");
  });
});

describe("C21-254 : plats, formules et titres de photo saisis avec une puce ou un point", () => {
  it("menu du jour", () => {
    const s = menu(["- soupe à l'oignon", "* salade.", "Velouté\nde potiron"], ["Formule midi 15 €."]);
    expect(s).toContain("🍲 Soupe à l'oignon\n🥗 Salade\n🍲 Velouté de potiron");
    expect(s).toContain("💶 Formule midi 15 €.\n");
    expect(menu(["Soupe"], ["Entrée + plat 15 €"])).toContain("💶 Formule : Entrée + plat 15 €.");
    // Un prix, un tiret dans le nom et une demi-portion restent écrits comme ils sont saisis.
    expect(menu(["Steak-frites 14,50 €", "1/2 poulet"], [])).toMatch(/Steak-frites 14,50 €\n🍗 1\/2 poulet\n/);
  });
  it("titre de photo", () => {
    expect(photoSubject("Salle.")).toBe("Salle");
    expect(photoSubject("Dessert du jour !")).toBe("Dessert du jour");
    expect(photoSubject("Burger maison")).toBe("Burger maison");
  });
});
