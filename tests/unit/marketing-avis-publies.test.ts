import { describe, expect, it } from "vitest";
import { anonymizeReviewExcerpt, isShowableReview } from "@/lib/google-posts/rules";
import { mentionsAlcohol } from "@/lib/marketing/alcohol";

describe("avis repris dans une publication (C04-234)", () => {
  it.each([
    // Le serveur porte le prénom de l'auteur, ou un numéro est retiré : la phrase entière part, le reste demeure.
    [
      "Très bon repas ! Camille en salle est adorable. On reviendra avec plaisir !",
      "Camille M",
      "Très bon repas ! On reviendra avec plaisir !",
    ],
    [
      "Repas excellent et équipe souriante. Contactez-moi au 06 12 34 56 78 pour des photos.",
      "Paul",
      "Repas excellent et équipe souriante.",
    ],
    ["Une soirée parfaite. Écrivez à paul.d@mail.fr", "Zoé", "Une soirée parfaite."],
    ["Un délice. Service assuré par Paul", "Paul D", "Un délice."],
    ["Très beau dîner, merci. Paul", "Paul D", "Très beau dîner, merci."],
    // Proches et enfants : jamais leur prénom.
    [
      "On a fêté l'anniversaire de ma fille Léa, 8 ans, tout était parfait !",
      null,
      "On a fêté l'anniversaire de ma fille, 8 ans, tout était parfait !",
    ],
    [
      "Venus avec nos enfants, Tom et Jean-Paul, un régal du début à la fin.",
      null,
      "Venus avec nos enfants, un régal du début à la fin.",
    ],
    ["Mon mari a adoré le Tartare de la maison", null, "Mon mari a adoré le Tartare de la maison"],
  ])("%s", (text, author, expected) => {
    expect(anonymizeReviewExcerpt(text, author)).toBe(expected);
  });

  it("comparaison avec un autre restaurant nommé : jamais publiée ; avec rien de nommé, oui", () => {
    const ok = (text: string) => isShowableReview({ rating: 5, text });
    expect(ok("Mieux que chez Bouillon Fictif à côté, vraiment excellent et copieux.")).toBe(false);
    expect(ok("Bien meilleur que le Bistrot Fictif, une adresse à retenir.")).toBe(false);
    expect(ok("La meilleure blanquette du quartier, quel accueil !")).toBe(true);
  });

  it("« le Chablis était délicieux » est un vin, « à Chablis » une ville", () => {
    expect(mentionsAlcohol("Le Chablis était délicieux")).toBe(true);
    expect(mentionsAlcohol("Notre bistrot vous attend à Chablis")).toBe(false);
    expect(mentionsAlcohol("Sorbet maison, le cassis vient du jardin")).toBe(false);
  });
});
