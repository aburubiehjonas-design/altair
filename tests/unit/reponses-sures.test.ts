import { describe, expect, it } from "vitest";
import {
  checkAutoReply,
  citedRatings,
  leftoverMarkers,
  repairMarkers,
  reviewLanguage,
  sensitiveTopics,
} from "@/lib/reputation/reply-safety";
import { ReputationPolicyError, checkTemplate } from "@/lib/reputation/rules";

/** v0.611.4 (audit Marketing MKX-01 à 04) : réponses publiées sans relecture. */
describe("réponses sûres", () => {
  it("repère les marqueurs restés tels quels", () => {
    expect(leftoverMarkers("Bonjour @[Prénom], merci !")).toEqual(["@[Prénom]"]);
    expect(leftoverMarkers("Merci [Nom] et {{prenom}}")).toEqual(["[Nom]", "{{prenom}}"]);
    expect(leftoverMarkers("Merci Paul, à bientôt (5 ★).")).toEqual([]);
  });

  it("refuse un modèle avec @[Prénom] ou une autre note que la sienne", () => {
    expect(() => checkTemplate("Bonjour @[Prénom], merci", 5)).toThrow(ReputationPolicyError);
    expect(() => checkTemplate("Merci de nous attribuer 3 étoiles, une expérience digne de 5 étoiles.", 2)).toThrow(
      /3 étoiles/,
    );
    expect(checkTemplate("Merci {prenom} pour ces 5 étoiles !", 5)).toContain("5 étoiles");
    expect(citedRatings("cinq étoiles, 4/5 et 3★")).toEqual([3, 4, 5]);
  });

  it("retient les avis sensibles, quelle que soit la langue, ou avec un marqueur", () => {
    const en = { rating: 2, text: "The food was cold and we were overcharged on the bill, very disappointing." };
    const c = checkAutoReply(en, "Bonjour, merci pour votre avis.");
    expect(c.language).toBe("en");
    expect(c.topics).toContain("facturation");
    // La langue ne retient plus une réponse (Jonas, 25/12/2026) : seul le sujet sensible compte.
    expect(c.hold).toHaveLength(1);
    expect(
      checkAutoReply({ rating: 5, text: "Excellent repas, service parfait et très bon accueil." }, "Merci !").hold,
    ).toEqual([]);
    // Un avis positif qui parle d'allergie bien gérée n'est pas retenu.
    expect(
      checkAutoReply({ rating: 5, text: "Très bon, mon allergie a été bien prise en compte." }, "Merci !").topics,
    ).toEqual([]);
    expect(sensitiveTopics("J'ai été malade toute la nuit, intoxication")).toHaveLength(1);
    expect(
      reviewLanguage("(Translated by Google) Super (Original) The service was great and the food was amazing"),
    ).toBe("en");
  });

  it("contre-audit CA21-01 : retient les tournures graves, pas les phrases banales", () => {
    const grave: [string, string][] = [
      ["Je suis cœliaque et personne n'a su me répondre", "allergie"],
      ["Traces de gluten alors que je suis intolérant", "allergie"],
      ["Deux cheveux dans mon plat", "hygiene"],
      ["J'ai trouvé un cheveu", "hygiene"],
      ["Des rats dans la cour", "hygiene"],
      ["Une mouche dans la soupe", "hygiene"],
      ["Un bout de verre dans la salade", "hygiene"],
      ["Ma mère s'est étouffée avec une arête", "malaise"],
      ["On m'a volé mon sac", "conflit"],
      ["Franchement c'est du vol", "conflit"],
      ["Le serveur a tenu des propos homophobes", "conflit"],
      ["J'ai été débité 2 fois", "facturation"],
      ["On nous a compté le vin deux fois", "facturation"],
    ];
    for (const [text, code] of grave)
      expect([text, sensitiveTopics(text).map((t) => t.code)]).toEqual([text, expect.arrayContaining([code])]);
    for (const text of [
      "La volaille était sèche et le service lent",
      "Commande prise à la volée, attente trop longue",
      "Une chaleur étouffante en terrasse",
      "Légumes à l'étouffée sans goût",
      "Je préfère payer deux fois plus cher ailleurs",
      "Dessert raté, dommage",
      "À côté des bateaux-mouches, trop bruyant",
      "Vol-au-vent tiède, sans plus",
      "Le vol-au-vent était froid",
      "Plat moyen, accueil froid et cadre vieillot",
    ])
      expect([text, sensitiveTopics(text)]).toEqual([text, []]);
  });

  it("contre-audit CA21-03 : gestes déplacés, vers, femme enceinte, morsure et chute", () => {
    const grave: [string, string][] = [
      ["Main baladeuse du patron", "conflit"],
      ["Le serveur m'a mis la main sur la cuisse", "conflit"],
      ["Vers dans le poisson", "hygiene"],
      ["J'ai trouvé un ver vivant dans ma salade", "hygiene"],
      ["Il y avait des vers dans la viande", "hygiene"],
      ["Ma femme enceinte a eu du poisson cru sans prévenir", "hygiene"],
      ["Je suis enceinte et on m'a servi du lait cru", "hygiene"],
      ["Le chien du patron m'a mordu", "malaise"],
      ["Je suis tombée dans l'escalier, cheville cassée", "malaise"],
      ["Chute sur le sol mouillé, personne n'a aidé", "malaise"],
      ["Je me suis cassé une dent sur un noyau", "malaise"],
    ];
    for (const [text, code] of grave)
      expect([text, sensitiveTopics(text).map((t) => t.code)]).toEqual([text, expect.arrayContaining([code])]);
    for (const text of [
      "Arrivés vers 20 h, servis vers 21 h 30",
      "Direction les toilettes vers la cuisine, pas pratique",
      "Un verre d'eau après dix minutes",
      "Musique trop forte, les enceintes sont à côté des tables",
      "Situé dans l'enceinte du musée, cher pour ce que c'est",
      "Mordu de cuisine italienne, je suis déçu",
      "Nous sommes tombés sur ce restaurant par hasard, bof",
      "Tombé sur la table la plus bruyante",
      "Plat fait main sans saveur",
      "Crème brûlée trop cuite et viande coupée trop fine",
      "La main du chef est un peu lourde sur le sel",
    ])
      expect([text, sensitiveTopics(text)]).toEqual([text, []]);
  });

  it("répare une réponse publiée avec @[Prénom]", () => {
    expect(repairMarkers("Bonjour @[Prénom], merci pour votre visite.", "Paul")).toBe(
      "Bonjour Paul, merci pour votre visite.",
    );
    expect(repairMarkers("Bonjour @[Prénom], merci.", null)).toBe("Bonjour, merci.");
    expect(repairMarkers("Merci Paul.", "Paul")).toBeNull();
  });
});
