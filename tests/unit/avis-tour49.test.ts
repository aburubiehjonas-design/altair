import { describe, expect, it } from "vitest";
import { notesEtHeures } from "@/lib/format/espaces";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { REVIEW_THEMES, themesOf } from "@/lib/reputation/rules";
import { EVERYDAY_FOOD, EVERYDAY_PLACE, EVERYDAY_SERVICE } from "@/lib/reputation/theme-words";

/** Tour 49 : les phrases les plus courantes des avis français ne parlaient d'aucun thème. Avis inventés pour ce test. */
describe("thèmes des avis français de tous les jours", () => {
  it.each([
    [5, "On s'est régalés !", ["cuisine"], []],
    [5, "Très bien mangé, merci", ["cuisine"], []],
    [5, "Blanquette excellente", ["cuisine"], []],
    [5, "L'entrecôte était parfaite et les frites maison au top", ["cuisine"], []],
    [5, "Merci à Karim pour sa gentillesse", ["service"], []],
    [5, "La patronne est adorable, on se régale à chaque fois", ["service", "cuisine"], []],
    [5, "Belle vue sur la place et bon tartare", ["ambiance", "cuisine"], []],
    [4, "Petite salle mais on y mange bien", ["cuisine"], []],
    [4, "On n'a pas bien mangé cette fois, mais l'équipe est gentille", ["service"], ["cuisine"]],
    [4, "Les pâtes étaient froides, dommage", [], ["cuisine"]],
    [3, "Tartare moyen, service agréable", ["service"], ["cuisine"]],
    [2, "On a mal mangé", [], ["cuisine"]],
    [1, "Immangeable", [], ["cuisine"]],
    [2, "Le patron nous a mal parlé", [], ["service"]],
  ] as const)("%i ★ %s", (rating, text, praised, regretted) => {
    const feel = reviewFeel(text, rating);
    expect([...feel.praised].sort()).toEqual([...praised].sort());
    expect([...feel.regretted].sort()).toEqual([...regretted].sort());
    for (const t of [...praised, ...regretted]) expect(themesOf(text)).toContain(t);
  });

  it.each(["Belle carte des vins", "Je recommande les yeux fermés", "What a pain to find this place"])(
    "ne devine pas de plat : %s",
    (text) => {
      expect(themesOf(text)).not.toContain("cuisine");
    },
  );

  it("chaque mot est écrit sans accent ni majuscule, et ne sert qu'un seul thème", () => {
    const all = [...EVERYDAY_FOOD, ...EVERYDAY_PLACE, ...EVERYDAY_SERVICE];
    for (const w of all) expect(w).toMatch(/^[a-z ]+$/);
    for (const w of all)
      expect(REVIEW_THEMES.filter((t) => (t.words as readonly string[]).includes(w))).toHaveLength(1);
  });
});

describe("« 5 ★ » et « 14 h 30 » ne se coupent pas en bout de ligne", () => {
  it("colle le nombre à son signe, sans toucher au reste", () => {
    expect(notesEtHeures("5 avis 5 ★ sur 30 jours")).toBe("5 avis 5\u00a0★ sur 30 jours");
    expect(notesEtHeures("mar., 12 h – 14 h 30 et 19 h – 22 h 30")).toBe(
      "mar., 12\u00a0h – 14\u00a0h\u00a030 et 19\u00a0h – 22\u00a0h\u00a030",
    );
    expect(notesEtHeures("2 heures")).toBe("2 heures");
  });
});
