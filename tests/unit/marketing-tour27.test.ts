import { describe, expect, it } from "vitest";
import { personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply, draftLanguage, sensitiveTopics } from "@/lib/reputation/reply-safety";
import { themesOf } from "@/lib/reputation/rules";

/** Tour 27 : la réponse d'avis (parfois publiée seule) ne remercie jamais d'un reproche et ne s'excuse pas d'un compliment. */
describe("Phrase personnalisée : reproches sans mot négatif", () => {
  it.each([
    [4, "Bon restaurant même si les portions sont petites", "quantite"],
    [4, "Très bien, sauf les toilettes", "proprete"],
    [4, "Très bon, le prix est élevé", "prix"],
    [4, "Prix un peu excessifs", "prix"],
    [4, "Bonne adresse, seul le service laisse à désirer", "service"],
    [4, "Super repas malgré l'attente", "attente"],
    [4, "Plats froids", "cuisine"],
    [4, "Service impeccable. Les desserts manquent d'originalité.", "cuisine"],
    [3, "Pas terrible, le plat manquait de goût", "cuisine"],
    [1, "Le service est tout sauf agréable", "service"],
    [1, "Merci pour l'accueil glacial", "service"],
    [1, "Bravo pour l'arnaque, addition gonflée", "prix"],
  ] as const)("%s ★ « %s »", (rating, text, theme) => {
    const f = reviewFeel(text, rating);
    expect(f.regretted).toContain(theme);
    expect(f.praised).not.toContain(theme);
  });

  it("un compliment et un reproche dans la même phrase restent séparés", () => {
    expect(reviewFeel("Service au top, plat un peu trop salé", 4)).toEqual({
      praised: ["service"],
      regretted: ["cuisine"],
    });
    expect(reviewFeel("Très bon repas, un peu bruyant", 4)).toEqual({ praised: ["cuisine"], regretted: ["ambiance"] });
    expect(reviewFeel("Accueil, cuisine et cadre parfaits", 4).praised).toEqual(["service", "cuisine", "ambiance"]);
  });

  it("un avis de 1 ★ ironique n'est jamais remercié", () => {
    expect(personalTouch({ rating: 1, text: "Super le service, 45 minutes pour un café" })).not.toMatch(
      /ravis|touchent|plaisir/,
    );
  });

  it("aucune excuse quand le client ne se plaint pas", () => {
    for (const t of [
      "Impossible d'être déçu par cette cuisine",
      "Bien mieux que le voisin où le service est lent et sale",
      "Cher mais ça les vaut",
      "On ne manque de rien, service adorable",
      "Le service ne manque pas de charme",
      "Malgré le monde, service rapide et efficace",
    ])
      expect(reviewFeel(t, 5).regretted, t).toEqual([]);
    expect(reviewFeel("Service rapide mais froid", 4).regretted).not.toContain("cuisine");
  });
});

describe("Sujets des avis : les pluriels comptent", () => {
  it.each([
    ["Desserts excellents", "cuisine"],
    ["Serveurs souriants", "service"],
    ["Plats froids", "cuisine"],
    ["Un peu chers", "prix"],
    ["Portions copieuses", "quantite"],
  ] as const)("« %s »", (text, theme) => {
    expect(themesOf(text)).toContain(theme);
  });
});

describe("Langue du brouillon", () => {
  it("avis courts en anglais reconnus, français et modèle du restaurant respectés", () => {
    for (const t of ["Great food", "Very good!", "Highly recommended", "The food was great and we loved it"])
      expect(draftLanguage(t, null, "fr").language, t).toBe("en");
    for (const t of ["Super", "Parfait", "Le best burger", "Très bon", null, "Excellent restaurant"])
      expect(draftLanguage(t, null, "fr").language, String(t)).toBe("fr");
    // Le modèle français du restaurant ne répond qu'aux avis en français (25/12/2026).
    const own = "Merci pour votre visite, à très bientôt !";
    expect(draftLanguage("Great food", own, "fr")).toEqual({ language: "en", template: null });
    expect(draftLanguage("Très bon", own, "fr")).toEqual({ language: "fr", template: own });
  });
});

/** Paris reçoit des touristes : leurs avis graves passaient et recevaient une réponse automatique. */
describe("Avis graves en anglais ou traduits par Google", () => {
  it.each([
    "My son threw up all night",
    "They refused to serve us because we are black",
    "I'm going to report you to the health department",
    "They charged my card twice",
    "The waiter touched me inappropriately",
    "The waiter yelled at us",
    "I found glass in my salad",
    "The chicken was pink and undercooked",
    "The meat was rotten",
    "I chipped my tooth on a stone",
    "I slipped on the wet floor and hurt my back",
    "We ended up in the ER",
    "The staff was drunk",
    "The chef spat in our food",
    "Mi hanno rubato la borsa",
    "Lebensmittelvergiftung nach dem Essen",
  ])("retenu : « %s »", (t) => {
    expect(sensitiveTopics(t).length).toBeGreaterThan(0);
  });
  it.each([
    "Glass of wine was too expensive",
    "Raw oysters were good but slow service",
    "The meat fell off the bone but it was cold",
    "They pushed us to order dessert",
    "The room was cold and the wait too long",
    "Bland chicken, plastic chairs",
  ])("non retenu : « %s »", (t) => {
    expect(sensitiveTopics(t)).toEqual([]);
  });
  it("la traduction jointe par Google est contrôlée aussi", () => {
    const c = checkAutoReply(
      { rating: 2, text: "食中毒になりました", translation: "I got food poisoning" },
      "Bonjour, nous sommes désolés.",
    );
    expect(c.hold.join()).toMatch(/hygiène/);
  });
});
