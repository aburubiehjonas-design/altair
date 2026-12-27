import { describe, expect, it } from "vitest";
import { personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";

/** Tour 91 (C21-247) : 51 avis inventés, surtout en anglais, lus avec la réponse envoyée sans relecture. */
describe("réponses aux avis en anglais", () => {
  it("une crainte démentie n'est pas un reproche, un vrai reproche en reste un", () => {
    expect(reviewFeel("I was worried it would be noisy but it was lovely and quiet.", 5).regretted).toEqual([]);
    expect(reviewFeel("The room was too noisy.", 4).regretted).toEqual(["ambiance"]);
  });
  it("« quick bite » et « pause rapide » ne remercient pas pour la rapidité, « quick service » si", () => {
    expect(reviewFeel("OK for a quick bite.", 3).praised).toEqual([]);
    expect(reviewFeel("Pour une pause rapide ça passe.", 3).praised).toEqual([]);
    expect(reviewFeel("Quick service", 4).praised).toContain("attente");
  });
  it("jamais « the service and the prompt service »", () => {
    const touch = personalTouch({ rating: 3, text: "Service was quick, food was meh." }, "en");
    expect(touch).toContain("the prompt service");
    expect(touch).not.toContain("the service and");
  });
  it("un décor industriel ou une cuisine corsée ne sont pas des reproches (tour 92)", () => {
    for (const t of [
      "Décor industriel très réussi.",
      "Une cuisine corsée et généreuse, on adore.",
      "Belle décoration industrielle et service adorable",
      "Cuisine ouverte au style industriel, superbe",
      "Charcuterie corse excellente",
    ])
      expect(reviewFeel(t, 5).regretted, t).toEqual([]);
    expect(reviewFeel("Décor industriel très réussi.", 5).praised).toEqual(["ambiance"]);
    expect(reviewFeel("Une cuisine corsée et généreuse, on adore.", 5).praised).toContain("cuisine");
    expect(reviewFeel("Belle décoration industrielle et service adorable", 5).praised).toContain("ambiance");
  });
  it("une addition corsée et un dessert industriel restent des reproches", () => {
    expect(reviewFeel("L'addition est un peu corsée", 3).regretted).toEqual(["prix"]);
    expect(reviewFeel("Des prix un peu corsés", 3).regretted).toEqual(["prix"]);
    for (const t of ["Desserts clairement industriels, dommage", "Plats industriels", "Le tiramisu est industriel"])
      expect(reviewFeel(t, 3).regretted, t).toEqual(["cuisine"]);
  });
  it("dire que rien n'est surgelé ni réchauffé est un compliment (tour 92)", () => {
    for (const t of [
      "Aucun plat surgelé ici, un régal",
      "Pas de plats réchauffés, cuisine maison",
      "Loin des desserts industriels, tout est maison",
      "Une cuisine qui réchauffe le cœur",
      "Des plats sans rien d'industriel",
    ])
      expect(reviewFeel(t, 5).regretted, t).toEqual([]);
    for (const t of ["Plats réchauffés", "Frites surgelées"])
      expect(reviewFeel(t, 2).regretted, t).toEqual(["cuisine"]);
  });
});
