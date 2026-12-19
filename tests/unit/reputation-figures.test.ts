import { describe, expect, it } from "vitest";
import { reviewStats } from "@/lib/reputation/rules";
import { reviewFigures } from "@/lib/reputation/figures";

const TODAY = "2026-12-18";
const r = (rating: number, reviewedOn: string, replied: boolean, source = "google") => ({
  rating,
  reviewedOn,
  repliedAt: replied ? new Date(`${reviewedOn}T12:00:00Z`) : null,
  source,
});

describe("Avis : les 4 chiffres du haut sont des Figures (audit Marketing MK-19)", () => {
  it("portent source, formule et période ; plateformes nommées", () => {
    const s = reviewStats(
      [r(5, "2026-12-10", true), r(2, "2026-12-01", false), r(4, "2026-06-01", true, "tripadvisor")],
      TODAY,
    );
    const f = reviewFigures(s, TODAY, false);
    expect(f.average).toMatchObject({
      value: "3.7",
      status: "real_unvalidated",
      period: { from: "2026-06-01", to: TODAY },
    });
    expect(f.average.sources[0]).toMatch(/Avis enregistrés dans ALTAIR \(Google, Tripadvisor\)/);
    expect(f.average90).toMatchObject({ value: "3.5", period: { from: "2026-09-20", to: TODAY } });
    expect(f.responseRate.value).toBe("66.7");
    expect(f.lateNegative.value).toBe("1");
    for (const x of Object.values(f)) expect(x.formula).not.toBe("");
  });
  it("aucun avis : « Donnée manquante », jamais 0", () => {
    const f = reviewFigures(reviewStats([], TODAY), TODAY, true);
    expect(f.average).toMatchObject({ value: null, status: "missing", isDemo: true });
    expect(f.responseRate.value).toBeNull();
    expect(f.average90.value).toBeNull();
  });
});
