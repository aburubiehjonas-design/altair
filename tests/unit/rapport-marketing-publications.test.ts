/** Rapport marketing du mois : actualités Google, Xiaohongshu et publications parues sur un seul réseau (C04-257). */
import { describe, expect, it } from "vitest";
import { reportLines, type MonthlyReport } from "@/lib/marketing/monthly-report";

const base: MonthlyReport = {
  establishment: "Le Bistrot",
  month: "2026-11",
  reviews: null,
  fiche: null,
  ficheMissing: true,
  social: { published: 4, failed: 0, partial: 1, xiaohongshu: 2 },
  customers: { created: 0, emailConsent: 0 },
};
const text = (r: MonthlyReport) =>
  reportLines(r)
    .flatMap((s) => [s.title, ...s.lines])
    .join("\n");

describe("publications du rapport du mois", () => {
  it("chaque réseau est compté, une parution partielle est dite", () => {
    const t = text({ ...base, googlePosts: 3 });
    expect(t).toContain("3 actualités parues");
    expect(t).toContain("Instagram, Facebook et Xiaohongshu");
    expect(t).toContain("4 publications parues, dont 1 sur un seul des réseaux demandés");
    expect(t).toContain("Xiaohongshu : 2 publications parues");
    expect(t).toContain("Aucune nouvelle fiche client.");
  });
  it("aucune actualité : dit si la fiche est reliée, tu sinon", () => {
    expect(text({ ...base, googlePosts: 0 })).toContain("Aucune actualité parue ce mois-là.");
    expect(text({ ...base, googlePosts: 0, ongoing: true })).toContain("Aucune actualité parue pour l'instant.");
    expect(text({ ...base, googlePosts: 0, ficheMissing: false })).not.toContain("actualité");
  });
  it("sans Xiaohongshu, le titre ne change pas", () => {
    expect(text({ ...base, social: { published: 1, failed: 0 } })).toContain(
      "Instagram et Facebook\n1 publication parue",
    );
  });
});
