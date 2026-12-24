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

  it("retient les avis sensibles, dans une autre langue ou avec un marqueur", () => {
    const en = { rating: 2, text: "The food was cold and we were overcharged on the bill, very disappointing." };
    const c = checkAutoReply(en, "Bonjour, merci pour votre avis.", "fr");
    expect(c.language).toBe("en");
    expect(c.topics).toContain("facturation");
    expect(c.hold.length).toBeGreaterThanOrEqual(2);
    expect(
      checkAutoReply({ rating: 5, text: "Excellent repas, service parfait et très bon accueil." }, "Merci !", "fr")
        .hold,
    ).toEqual([]);
    // Un avis positif qui parle d'allergie bien gérée n'est pas retenu.
    expect(
      checkAutoReply({ rating: 5, text: "Très bon, mon allergie a été bien prise en compte." }, "Merci !", "fr").topics,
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

  it("répare une réponse publiée avec @[Prénom]", () => {
    expect(repairMarkers("Bonjour @[Prénom], merci pour votre visite.", "Paul")).toBe(
      "Bonjour Paul, merci pour votre visite.",
    );
    expect(repairMarkers("Bonjour @[Prénom], merci.", null)).toBe("Bonjour, merci.");
    expect(repairMarkers("Merci Paul.", "Paul")).toBeNull();
  });
});
