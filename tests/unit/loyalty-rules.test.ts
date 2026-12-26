import { describe, expect, it } from "vitest";
import { loyaltyState, memberVisits, loyaltySummary } from "@/lib/loyalty/rules";
import { inSegment } from "@/lib/marketing/rules";

describe("fidélité : règles", () => {
  it("solde, récompenses disponibles et progression", () => {
    expect(loyaltyState({ visits: 0, adjustments: 0, consumed: 0 }, 10)).toEqual({
      balance: 0,
      available: 0,
      progress: 0,
      toNext: 10,
    });
    expect(loyaltyState({ visits: 9, adjustments: 0, consumed: 0 }, 10)).toEqual({
      balance: 9,
      available: 0,
      progress: 9,
      toNext: 1,
    });
    expect(loyaltyState({ visits: 23, adjustments: 2, consumed: 10 }, 10)).toEqual({
      balance: 15,
      available: 1,
      progress: 5,
      toNext: 5,
    });
    expect(loyaltyState({ visits: 20, adjustments: 0, consumed: 0 }, 10).available).toBe(2);
  });
  it("un solde négatif (règle changée après coup) ne donne rien", () => {
    expect(loyaltyState({ visits: 3, adjustments: 0, consumed: 5 }, 5)).toEqual({
      balance: -2,
      available: 0,
      progress: 0,
      toNext: 5,
    });
  });
  it("refuse une règle hors bornes ou des nombres non entiers", () => {
    expect(() => loyaltyState({ visits: 1, adjustments: 0, consumed: 0 }, 1)).toThrow(RangeError);
    expect(() => loyaltyState({ visits: 1, adjustments: 0, consumed: 0 }, 51)).toThrow(RangeError);
    expect(() => loyaltyState({ visits: 1.5, adjustments: 0, consumed: 0 }, 10)).toThrow(RangeError);
  });
  it("résumé lisible", () => {
    expect(loyaltySummary(loyaltyState({ visits: 3, adjustments: 0, consumed: 0 }, 10), 10)).toBe(
      "3 / 10 visites vers la prochaine",
    );
    expect(loyaltySummary(loyaltyState({ visits: 12, adjustments: 0, consumed: 0 }, 10), 10)).toBe(
      "1 récompense disponible · 2 / 10 visites vers la prochaine",
    );
  });
  it("segments de campagne fidélité", () => {
    const base = { vip: false, birthday: null, visits: 4, firstVisit: null, lastVisit: null };
    expect(inSegment("recompense", { ...base, loyalty: { available: 1, toNext: 3 } }, "2026-11-30")).toBe(true);
    expect(inSegment("recompense", { ...base, loyalty: null }, "2026-11-30")).toBe(false);
    expect(inSegment("presque", { ...base, loyalty: { available: 0, toNext: 1 } }, "2026-11-30")).toBe(true);
    expect(inSegment("presque", { ...base, loyalty: { available: 1, toNext: 1 } }, "2026-11-30")).toBe(false);
    expect(inSegment("presque", base, "2026-11-30")).toBe(false);
  });
});

describe("venues d'un membre (C04-265)", () => {
  it("un tampon est une visite, une carte sans tampon n'est pas « 0 visite »", () => {
    expect(memberVisits(0, 3)).toBe("3 visites tamponnées");
    expect(memberVisits(2, 1)).toBe("3 visites, dont 1 par tampon");
    expect(memberVisits(1, 0)).toBe("1 visite");
    expect(memberVisits(5, -1)).toBe("5 visites · 1 visite retirée");
    expect(memberVisits(0, 0)).toBe("Carte prise, pas encore de visite");
  });
});
