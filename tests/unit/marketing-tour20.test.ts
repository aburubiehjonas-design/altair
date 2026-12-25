import { describe, expect, it } from "vitest";
import { analyzeClients } from "@/lib/customers/analytics";
import { deLieu } from "@/lib/format/lieu";
import { anonymizeReviewExcerpt } from "@/lib/google-posts/rules";
import { personalize } from "@/lib/marketing/rules";
import { personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";
import { repairMarkers } from "@/lib/reputation/reply-safety";
import { buildReplyDraft, firstNameOf } from "@/lib/reputation/rules";
import { ideaCaption } from "@/lib/social/insights";

const opts = {
  establishment: "Le Soleil",
  signature: "L'équipe",
  action: "remercier" as const,
  template: null as string | null,
  tone: "chaleureux" as const,
  language: "fr" as const,
  forbiddenWords: [] as string[],
};

describe("nom du restaurant après « de » (C04-136)", () => {
  it("contracte l'article et élide la voyelle", () => {
    expect(deLieu("Le Bistrot du Port")).toBe("du Bistrot du Port");
    expect(deLieu("Les Halles")).toBe("des Halles");
    expect(deLieu("La Table")).toBe("de La Table");
    expect(deLieu("Allard")).toBe("d'Allard");
    expect(deLieu("Leon")).toBe("de Leon");
  });
  it("dans les réponses aux avis, avec ou sans modèle, et dans les légendes", () => {
    const r = { rating: 5, author: null, text: "Parfait" };
    expect(buildReplyDraft(r, opts).text).toContain("toute l'équipe du Soleil.");
    expect(buildReplyDraft(r, { ...opts, tone: "formel" }).text).toContain("l'équipe du Soleil.");
    const tpl = (template: string, establishment = "Le Soleil") =>
      buildReplyDraft(r, { ...opts, template, establishment }).text;
    expect(tpl("L'équipe de {etablissement}, à bientôt au {etablissement}.")).toBe(
      "L'équipe du Soleil, à bientôt au Soleil.",
    );
    expect(tpl("À bientôt au {etablissement}.", "Bistrot Martin")).toBe("À bientôt au Bistrot Martin.");
    expect(tpl("L'équipe du {etablissement}.", "Bistrot Martin")).toBe("L'équipe du Bistrot Martin.");
    expect(ideaCaption({ kind: "nouveau", dish: "Tarte" }, "Le Soleil")).toContain("à la carte du Soleil :");
  });
});

describe("prénom de l'auteur d'un avis (C04-137)", () => {
  it.each([
    ["Marie Dupont", "Marie"],
    ["MARIE", "Marie"],
    ["LE GALL Pierre", "Pierre"],
    ["jean-marc", "Jean-Marc"],
    ["🌸 Lola", "Lola"],
    ["Élodie B.", "Élodie"],
    ["M. Dupont", null],
    ["Mme Durand", null],
    ["J. Martin", null],
    ["jean75", null],
    ["Un gourmand", null],
    ["La gourmande", null],
    ["Famille Petit", null],
    ["Client Google", null],
    ["عبد الرحمن", null],
    ["Abd El Karim", null],
    ["محمد علي", "محمد"],
    ["Abdelkader B.", "Abdelkader"],
    ["Abou Diallo", "Abou"],
    ["王小明", "王小明"],
    ["", null],
    [null, null],
  ])("%s → %s", (author, first) => expect(firstNameOf(author)).toBe(first));
});

describe("modèle de réponse sans prénom connu (C04-138)", () => {
  it("aucune virgule orpheline", () => {
    const t = (template: string) =>
      buildReplyDraft({ rating: 5, author: "jean75", text: null }, { ...opts, template }).text;
    expect(t("{prenom}, merci pour votre avis !")).toBe("Merci pour votre avis !");
    expect(t("Cher {prenom}, merci pour votre avis.")).toBe("Bonjour, merci pour votre avis.");
    expect(t("Bonjour {prenom}, merci.")).toBe("Bonjour, merci.");
    // Émoji ou guillemet avant le prénom (contre-audit du tour 19).
    expect(personalize("🎁 {prénom}, un cadeau vous attend", null)).toBe("🎁 Un cadeau vous attend");
    expect(personalize("« {prénom}, à bientôt »", null)).toBe("« À bientôt »");
    expect(personalize("Merci ! 🎉 {prénom}, revenez vite", null)).toBe("Merci ! 🎉 Revenez vite");
    expect(personalize("🎁 {prénom}, un cadeau", "Léa")).toBe("🎁 Léa, un cadeau");
    expect(personalize("Chère {prénom}, vous nous manquez", null)).toBe("Bonjour, vous nous manquez");
    expect(repairMarkers("@[Prénom], merci pour votre avis.", null)).toBe("Merci pour votre avis.");
  });
});

describe("ce que le client a vraiment aimé (C04-139)", () => {
  it("« un peu d'attente » n'est jamais remercié comme de la rapidité", () => {
    expect(reviewFeel("Bon accueil, un peu d'attente", 3)).toEqual({ praised: ["service"], regretted: ["attente"] });
    expect(personalTouch({ rating: 3, text: "Bon accueil, un peu d'attente" })).not.toMatch(/rapidité/);
    expect(reviewFeel("Service rapide", 5).praised).toContain("attente");
    expect(reviewFeel("Sans attente, parfait", 5).praised).toEqual(["attente"]);
  });
  it("« seul bémol le bruit », « dommage car »", () => {
    expect(reviewFeel("Très bon repas, seul bémol le bruit", 4)).toEqual({
      praised: ["cuisine"],
      regretted: ["ambiance"],
    });
    expect(reviewFeel("Service parfait, aucun bémol", 5)).toEqual({ praised: ["service"], regretted: [] });
    expect(reviewFeel("Portions minuscules, dommage car l'accueil était chaleureux", 2)).toEqual({
      praised: ["service", "ambiance"],
      regretted: ["quantite"],
    });
  });
  it("faux amis : comptoir long, froid dehors, pas de réservation", () => {
    expect(reviewFeel("Long comptoir en zinc, ambiance d'époque", 5)).toEqual({
      praised: ["ambiance"],
      regretted: [],
    });
    expect(reviewFeel("Froid dehors mais chaleureux dedans", 5)).toEqual({ praised: ["ambiance"], regretted: [] });
    expect(reviewFeel("Plat froid servi en terrasse", 2).regretted).toContain("cuisine");
    expect(reviewFeel("Pas besoin de réservation", 5).praised).toEqual([]);
    expect(reviewFeel("Service trop long", 4).regretted).toContain("attente");
  });
});

describe("réponse sans redite (C04-140)", () => {
  it("un seul « merci pour » et un seul « toute l'équipe » quelle que soit la tournure", () => {
    for (const text of [
      "Service top",
      "Prix doux",
      "Ambiance parfaite",
      "Plats délicieux",
      "Super accueil",
      "Bon plat",
    ]) {
      const t = buildReplyDraft({ rating: 5, author: null, text }, { ...opts, keywords: ["terrasse", "brunch"] }).text;
      expect(t.match(/toute l'équipe/g), t).toHaveLength(1);
      expect(t.match(/Merci/g), t).toHaveLength(1);
      expect(t).toMatch(/Au plaisir de vous retrouver : (terrasse, brunch|brunch, terrasse)\./);
    }
  });
});

describe("avis traduit par Google (C04-141)", () => {
  it("l'extrait publié garde les mots du client seulement", () => {
    expect(
      anonymizeReviewExcerpt(
        "(Translated by Google) Lovely dinner with Anna\n\n(Original)\nTrès beau dîner, merci Anna",
        "Anna K",
      ),
    ).toBe("Très beau dîner, merci");
    expect(anonymizeReviewExcerpt("a".repeat(50) + " " + "b ".repeat(300), null, 400).length).toBeGreaterThan(200);
  });
});

describe("habitués à faire revenir (C04-142)", () => {
  it("compte les clients venus trois fois : zéro ne veut pas dire « tous revenus »", () => {
    const v = (customerId: string, day: string) => ({ customerId, day, status: "terminee", covers: 2 });
    expect(analyzeClients([v("a", "2026-11-01")], "2026-11-30")).toMatchObject({ regulars: 0, atRisk: [] });
    const three = ["2026-09-01", "2026-10-01", "2026-11-01"].map((d) => v("a", d));
    expect(analyzeClients(three, "2026-11-30")).toMatchObject({ regulars: 1, atRisk: [] });
  });
});
