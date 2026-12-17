import { describe, expect, it } from "vitest";
import { analyzeClients, lastMonths, shiftDay } from "@/lib/customers/analytics";

const v = (customerId: string, day: string, status = "terminee", covers = 2) => ({ customerId, day, status, covers });

describe("analyse de la clientèle", () => {
  it("mois et décalages", () => {
    expect(lastMonths("2026-11-30", 3)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(lastMonths("2026-01-15", 2)).toEqual(["2025-12", "2026-01"]);
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("actifs, nouveaux, revenus, non-venues, couverts", () => {
    const a = analyzeClients(
      [
        v("ancien", "2024-01-10"),
        v("ancien", "2026-06-01"),
        v("ancien", "2026-06-11", "arrivee", 4),
        v("nouveau", "2026-11-02"),
        v("nouveau", "2026-11-20", "no_show"),
        v("futur", "2026-12-24", "confirmee"),
        v("annule", "2026-10-10", "annulee"),
      ],
      "2026-11-30",
    );
    expect(a).toMatchObject({
      activeClients: 2,
      newClients: 1,
      returningClients: 1,
      honoredInWindow: 3,
      noShowsInWindow: 1,
      coversInWindow: 8,
    });
    expect(a.visitsPerActive.sort()).toEqual([1, 2]);
    expect(a.gapsDays).toEqual([10]);
    expect(a.monthly).toHaveLength(12);
    expect(a.monthly.at(-1)).toEqual({ month: "2026-11", newClients: 1, returningClients: 0, visits: 1 });
    expect(a.monthly.find((m) => m.month === "2026-06")).toEqual({
      month: "2026-06",
      newClients: 0,
      returningClients: 1,
      visits: 2,
    });
    expect(a.top.map((t) => t.customerId)).toEqual(["ancien", "nouveau"]);
  });

  it("habitués à faire revenir : 3 visites ou plus, absents depuis plus de 90 jours", () => {
    const a = analyzeClients(
      [
        v("perdu", "2026-01-01"),
        v("perdu", "2026-02-01"),
        v("perdu", "2026-03-01"),
        v("fidele", "2026-09-01"),
        v("fidele", "2026-10-01"),
        v("fidele", "2026-11-01"),
        v("rare", "2026-01-05"),
        v("rare", "2026-02-05"),
      ],
      "2026-11-30",
    );
    expect(a.atRisk.map((x) => x.customerId)).toEqual(["perdu"]);
  });

  it("aucune donnée : tout à zéro, listes vides", () => {
    const a = analyzeClients([], "2026-11-30");
    expect(a).toMatchObject({
      activeClients: 0,
      newClients: 0,
      returningClients: 0,
      atRisk: [],
      top: [],
      visitsPerActive: [],
      gapsDays: [],
    });
  });
});
