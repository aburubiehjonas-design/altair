import { describe, expect, it } from "vitest";
import { unusualWords } from "@/lib/reputation/ordinary-words";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/** Tour 89 (C21-245, C21-246) : 92 avis inventés, lus un par un avec leur réponse. */
describe("compliments et reproches bien compris", () => {
  it("« jamais arrivé trop vite » n'est pas un reproche, « trop vite » en reste un", () => {
    expect(reviewFeel("Le plat n'est jamais arrivé trop vite, on a pris notre temps.", 5).regretted).toEqual([]);
    expect(reviewFeel("Les plats arrivent trop vite", 4).regretted).toContain("cuisine");
  });
  it("une addition corsée n'est jamais remerciée", () => {
    expect(reviewFeel("Très bonne table, addition un peu corsée.", 4).praised).toEqual([]);
  });
  it("des frites surgelées sont un reproche", () => {
    expect(reviewFeel("Bon burger, frites surgelées.", 3)).toEqual({ praised: [], regretted: ["cuisine"] });
  });
  it("« service correct, desserts industriels » : seuls les desserts sont regrettés", () => {
    expect(reviewFeel("Service correct, desserts industriels.", 3)).toEqual({ praised: [], regretted: ["cuisine"] });
  });
});

describe("compliments simples envoyés sans attendre, faits graves toujours relus", () => {
  const hold = (rating: number, text: string) =>
    checkAutoReply({ rating, text }, "Merci pour votre avis.", "Le Zinc").hold;
  it.each([
    "Aucune attente malgré le monde, chapeau.",
    "Le patron nous a offert le digestif, quelle générosité.",
    "Anniversaire de ma mère réussi grâce à vous.",
    "Les enfants ont dévoré leur assiette.",
    "Le filet de bœuf fond dans la bouche.",
    "Petite salle, grand cœur.",
    "On reviendra, c'est certain, même si ce n'est pas la porte à côté.",
  ])("%s", (text) => expect(hold(5, text)).toEqual([]));

  it("les mêmes mots dans un fait grave attendent une personne", () => {
    expect(unusualWords("J'ai eu mal au cœur toute la nuit")).not.toEqual([]);
    expect(unusualWords("Je me suis brûlé la bouche")).not.toEqual([]);
    expect(unusualWords("On m'a coincé la main dans la porte")).not.toEqual([]);
    expect(hold(3, "Drôle d'odeur dans la salle")).not.toEqual([]);
  });
});
