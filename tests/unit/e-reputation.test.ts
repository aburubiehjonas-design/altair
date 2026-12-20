import { describe, expect, it } from "vitest";
import { themeTrend } from "@/lib/reputation/rules";
import { reportLines, type MonthlyReport } from "@/lib/marketing/monthly-report";

describe("évolution des thèmes (v0.698)", () => {
  const r = (reviewedOn: string, rating: number, text: string) => ({ reviewedOn, rating, text });
  it("compare les critiques des 90 derniers jours aux 90 d'avant", () => {
    const t = themeTrend(
      [
        r("2026-12-10", 1, "Service très lent"),
        r("2026-12-01", 2, "Serveur désagréable"),
        r("2026-11-20", 1, "Attente interminable, service lent"),
        r("2026-12-15", 5, "Plats délicieux"),
        r("2026-08-01", 1, "Plats froids"),
        r("2026-07-20", 2, "Plats sans goût"),
        r("2026-07-01", 1, "Plats tièdes"),
        r("2025-01-01", 1, "Service lent"),
      ],
      "2026-12-20",
    );
    const service = t.find((x) => x.code === "service");
    expect(service).toMatchObject({ negativeBefore: 0, trend: "hausse" });
    expect(service!.negative).toBeGreaterThanOrEqual(2);
    const plats = t.find((x) => x.negativeBefore >= 2);
    expect(plats?.trend).toBe("baisse");
    expect(t.every((x) => x.negative + x.negativeBefore + x.positive + x.positiveBefore > 0)).toBe(true);
  });
});

describe("rapport du mois : thèmes et sujets sensibles (v0.698)", () => {
  const base: MonthlyReport = {
    establishment: "Le Jour",
    month: "2026-11",
    reviews: {
      count: 10,
      previous: 8,
      average: "4.2",
      replied: 9,
      low: 1,
      complete: true,
      themes: [{ label: "Service et accueil", positive: 4, negative: 1 }],
      sensitive: 2,
    },
    fiche: null,
    ficheMissing: false,
    social: null,
    customers: null,
  };
  it("ajoute les thèmes et le nombre d'avis sensibles, rien quand il n'y en a pas", () => {
    const lines = reportLines(base)[0]!.lines;
    expect(lines).toContain("Thèmes du mois : Service et accueil (4 positifs, 1 négatif)");
    expect(lines).toContain("2 avis sensibles (hygiène, allergie, facturation…) à lire");
    const none = reportLines({ ...base, reviews: { ...base.reviews!, themes: [], sensitive: 0 } })[0]!.lines;
    expect(none.some((l) => l.startsWith("Thèmes") || l.includes("sensible"))).toBe(false);
  });
});
