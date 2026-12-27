/** Audit 360° Google, tour 76 : langue et ton des réponses aux avis courts. */
import { describe, expect, it } from "vitest";
import { kitchenWords } from "@/lib/seo/rules";
import { draftLanguage, reviewLanguage } from "@/lib/reputation/reply-safety";
import { templateDraft } from "@/lib/google-posts/rules";
import { reviewFeel } from "@/lib/reputation/personal-touch";

const MODEL = "Merci {prenom}, à bientôt !";

describe("langue d'un avis court", () => {
  it.each([
    "Pizza excellente",
    "Super pizza",
    "Pizza froide",
    "On a adoré",
    "Un must",
    "Super staff",
    "Local propre",
    "Burger incroyable",
    "Excelente",
  ])("« %s » : un avis français ou incertain garde le modèle du restaurant (C21-224)", (text) => {
    expect(draftLanguage(text, MODEL, "fr")).toEqual({ language: "fr", template: MODEL });
  });

  it.each([
    ["Best pizza ever", "en"],
    ["Superb meal", "en"],
    ["Perfect", "en"],
    ["Ottima pizza", "it"],
    ["Comida fría", "es"],
    ["Atendimento péssimo", "pt"],
    ["Nettes Personal", "de"],
  ])("« %s » : langue reconnue (%s)", (text, lang) => {
    expect(reviewLanguage(text)).toBe(lang);
  });

  it("espagnol ou portugais, impossible à dire : réponse en anglais, jamais en français (C21-225)", () => {
    expect(draftLanguage("Excelente comida", MODEL, "fr")).toEqual({ language: "en", template: null });
  });
});

describe("ce que le client a aimé ou regretté (C21-226)", () => {
  it.each([
    ["Les frites étaient molles, le steak parfait", 3, [], ["cuisine"]],
    ["Serveurs sympas mais 45 minutes pour deux burgers", 3, ["service"], ["attente"]],
    ["Tout est fait maison, ça vaut l'attente", 5, [], []],
  ] as const)("« %s »", (text, rating, praised, regretted) => {
    expect(reviewFeel(text, rating)).toEqual({ praised, regretted });
  });
});

describe("titre de la page publique lu par Google (C21-228)", () => {
  it.each([
    [["Italienne", "Française"], "Restaurant italien, français", "cuisine italienne, française"],
    [["Italien"], "Restaurant italien", "cuisine italienne"],
    [["Pizza", "Italienne"], "Restaurant pizza, italien", "pizza, cuisine italienne"],
    [["Brasserie"], "Brasserie", "brasserie"],
    [["Japonaise", "Japonais"], "Restaurant japonais", "cuisine japonaise"],
    [[], "Restaurant", ""],
  ])("%s", (cuisines, restaurant, kitchen) => {
    expect(kitchenWords(cuisines)).toEqual({ restaurant, kitchen });
  });
});

describe("actualité d'événement sans date (C21-227)", () => {
  it("« Soirée jazz ! » : pas de point d'exclamation au milieu de la phrase", () => {
    const { summary } = templateDraft(
      { source: "evenement", key: "e", title: "soirée jazz !", when: null, description: null, visualId: null },
      { name: "Chez Paul", city: null, today: "2026-12-27" },
    );
    expect(summary).toMatch(/^🎉 Soirée jazz chez Paul, votre restaurant !/);
  });
});
