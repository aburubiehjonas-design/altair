import { describe, expect, it } from "vitest";
import { isShowableReview, seasonalMoments, templateDraft } from "@/lib/google-posts/rules";
import { checkAutoReply } from "@/lib/reputation/reply-safety";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { detectReviewLanguage } from "@/lib/reputation/review-language";
import { buildReplyDraft, defaultSignature, REPLY_ACTIONS, TONES } from "@/lib/reputation/rules";

/** Google, tour 41 (C21-145, C21-146) : réponses relues phrase par phrase. */
const reply = (rating: number, text: string | null, over: object = {}) =>
  buildReplyDraft(
    { rating, author: "Claire Martin", text },
    {
      establishment: "Le Patio",
      signature: defaultSignature("Le Patio", "fr"),
      action: "remercier",
      template: null,
      tone: "chaleureux",
      language: "fr",
      forbiddenWords: [],
      ...over,
    },
  ).text;

describe("note sans texte", () => {
  it("la réponse ne parle jamais de mots ou de remarques que le client n'a pas écrits", () => {
    for (const language of ["fr", "en"] as const)
      for (const { code: tone } of TONES)
        for (const { code: action } of REPLY_ACTIONS)
          for (const rating of [1, 2, 3, 4, 5])
            for (const text of [null, "", "👍👍"]) {
              const t = reply(rating, text, { language, tone, action });
              expect(t).not.toMatch(/\bmots\b|paroles|remarques|nous écrire|kind words|comments|to write/);
              expect(t).toContain("Patio");
              expect(checkAutoReply({ rating, text }, t).hold).toEqual([]);
            }
  });
  it("un avis écrit, même d'un mot, garde le remerciement pour les mots", () => {
    expect(reply(5, "Top")).toContain("ces mots qui font plaisir");
  });
  it("le modèle du restaurant reste tel quel", () => {
    expect(reply(5, null, { template: "Merci {prenom}, à bientôt !" })).toBe("Merci Claire, à bientôt !");
  });
});

describe("compliments et reproches", () => {
  it("nommer les toilettes n'est pas louer la propreté", () => {
    expect(reviewFeel("Personnel sympathique, toilettes à rafraîchir", 4)).toEqual({
      praised: ["service"],
      regretted: ["proprete"],
    });
    expect(reviewFeel("Toilettes au sous-sol, bon plat", 4).praised).not.toContain("proprete");
    expect(reviewFeel("Salle très propre", 5).praised).toContain("proprete");
  });
  it("« à tomber » et « très pro » n'attendent plus une relecture ; « tomber malade » si", () => {
    const hold = (rating: number, text: string) => checkAutoReply({ rating, text }, "Merci.").hold;
    expect(hold(5, "Le café gourmand est à tomber, et les prix restent doux.")).toEqual([]);
    expect(hold(4, "Service un peu long mais le personnel s'est excusé et a offert le café, très pro")).toEqual([]);
    expect(hold(5, "Très bon mais de quoi tomber malade ensuite")).toHaveLength(1);
  });
  it("« No complaints whatsoever » est un avis en anglais", () => {
    expect(detectReviewLanguage("No complaints whatsoever")).toBe("en");
  });
});

describe("actualités Google préparées toutes seules (C21-147)", () => {
  it("un moment de l'année n'affirme jamais ce que le restaurant sert", () => {
    const e = { name: "Le Patio", city: "Paris", postalCode: "75011", style: null, keywords: [], today: "2027-01-01" };
    for (const day of ["2027-01-02", "2027-01-30", "2027-06-18", "2027-11-17"])
      for (const moment of seasonalMoments(day)) {
        const { summary } = templateDraft({ source: "saison", key: moment.code, moment }, e as never);
        expect(summary).not.toMatch(/est de retour|place aux crêpes|nouveau arrive|soirée festive|partent vite/i);
      }
  });
  it("l'avis cité est en français ou en anglais, et sans fait à faire lire", () => {
    const ok = (text: string) => isShowableReview({ rating: 5, text });
    expect(ok("Très bon accueil, plats délicieux, nous reviendrons.")).toBe(true);
    expect(ok("Great food and lovely staff, thank you!")).toBe(true);
    expect(ok("Muy buena comida y trato excelente")).toBe(false);
    expect(ok("Jättegod mat och trevlig personal")).toBe(false);
    expect(ok("Great food but the waiter followed me to the toilets")).toBe(false);
  });
});
