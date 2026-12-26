import { describe, expect, it } from "vitest";
import { momentOnRestDay, seasonalMoments, templateDraft } from "@/lib/google-posts/rules";

const at = (day: string, code: string) => seasonalMoments(day).find((m) => m.code.startsWith(code))!;
const MARDI_SAMEDI = { openWeekdays: [2, 3, 4, 5, 6], specialDays: [] };

describe("fête qui tombe le jour de repos (C04-229)", () => {
  it("fête des mères, un dimanche : jamais annoncée par un restaurant fermé le dimanche", () => {
    const meres = at("2027-05-25", "fete-des-meres");
    expect(momentOnRestDay(meres, MARDI_SAMEDI)).toBe(true);
    expect(momentOnRestDay(meres, { openWeekdays: [1, 2, 3, 4, 5, 6, 7], specialDays: [] })).toBe(false);
  });

  it("horaires inconnus : rien n'en est déduit", () => {
    expect(momentOnRestDay(at("2027-05-25", "fete-des-meres"), { openWeekdays: null, specialDays: [] })).toBe(false);
  });

  it("ouverture ou fermeture particulière notée sur la fiche Google : elle passe avant l'habitude", () => {
    const meres = at("2027-05-25", "fete-des-meres"),
      jour = (closed: boolean) => [{ date: meres.day, closed }];
    expect(momentOnRestDay(meres, { ...MARDI_SAMEDI, specialDays: jour(false) })).toBe(false);
    expect(momentOnRestDay(meres, { openWeekdays: null, specialDays: jour(true) })).toBe(true);
  });

  it("une période (été, rentrée, fêtes de fin d'année) n'est pas un jour", () => {
    for (const [day, code] of [
      ["2027-06-22", "ete"],
      ["2027-08-30", "rentree"],
      ["2027-12-10", "fetes"],
    ] as const)
      expect(momentOnRestDay(at(day, code), { openWeekdays: [], specialDays: [] }), code).toBe(false);
  });

  it("période : le texte ne dit pas « pour l'occasion » (C04-231)", () => {
    const text = (day: string, code: string) =>
      templateDraft(
        { source: "saison", key: "x", moment: at(day, code) },
        { name: "Le Fictif", city: "Paris", today: day, publishDay: day },
      ).summary;
    expect(text("2027-12-10", "fetes")).toMatch(/^\S+ Les fêtes de fin d'année approchent ! Repas de fin d'année/);
    expect(text("2027-06-22", "ete")).not.toContain("pour l'occasion");
    expect(text("2027-05-25", "fete-des-meres")).toContain("Le Fictif vous accueille pour l'occasion.");
  });
});
