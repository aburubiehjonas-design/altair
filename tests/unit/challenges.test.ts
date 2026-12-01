import { describe, expect, it } from "vitest";
import { challengeState, computeChallenge, lineMatches, scoreText, type ChallengeDef, type ChallengeLine } from "@/lib/team/challenges";

const def = (over: Partial<ChallengeDef> = {}): ChallengeDef => ({
  establishmentId: "e1", metric: "quantite", keywords: ["double"], categories: [], fromDay: "2026-12-01", toDay: "2026-12-31",
  rewards: [{ rank: 1, label: "200 €" }, { rank: 2, label: "100 €" }], targetValue: "10", ...over,
});
const L = (server: string | null, product: string, qty: string | null, ht: string, date = "2026-12-05", category: string | null = "Bar"): ChallengeLine =>
  ({ establishmentId: "e1", businessDate: date, serverName: server, product, category, quantity: qty, amountHt: ht });

describe("challenges des serveurs (SALES-CHALLENGE-001 à 003)", () => {
  it("mots entiers, pluriel, sans accents ; familles ; vide = tout", () => {
    expect(lineMatches({ keywords: ["double"], categories: [] }, { product: "Double Whisky", category: null })).toBe(true);
    expect(lineMatches({ keywords: ["double"], categories: [] }, { product: "Expressos doubles", category: null })).toBe(true);
    expect(lineMatches({ keywords: ["vin"], categories: [] }, { product: "Salade vinaigrette", category: null })).toBe(false);
    expect(lineMatches({ keywords: ["vin"], categories: [] }, { product: "Verre de vin rouge", category: null })).toBe(true);
    expect(lineMatches({ keywords: ["apéritif"], categories: [] }, { product: "APERITIF maison", category: null })).toBe(true);
    expect(lineMatches({ keywords: [], categories: ["dessert"] }, { product: "Tiramisu", category: "Desserts" })).toBe(true);
    expect(lineMatches({ keywords: [], categories: [] }, { product: null, category: null })).toBe(true);
  });

  it("classement par quantité, ex æquo, récompenses, objectif collectif, période et établissement", () => {
    const b = computeChallenge(def(), [
      L("Julie", "Double whisky", "3", "24"), L("julie ", "Double expresso", "1", "3"),
      L("Marc", "Double whisky", "4", "32"), L("Léa", "Double whisky", "2", "16"), L("Léa", "Double rhum", "2", "16"),
      L("Marc", "Bière", "10", "50"), L(null, "Double whisky", "9", "72"),
      L("Marc", "Double whisky", "5", "40", "2026-11-30"), { ...L("Marc", "Double whisky", "5", "40"), establishmentId: "e2" },
    ], [{ serverKey: "julie", label: "Julie", employeeId: "emp-j", employeeName: "Julie Martin", minutes: 600 }]);
    // Julie 3 + 1, Léa 2 + 2, Marc 4 (la bière, novembre et l'autre établissement ne comptent pas) : trois premiers ex æquo.
    expect(b.rows.map((r) => [r.label, r.rank, r.score, r.reward])).toEqual([["Julie", 1, "4", "200 €"], ["Léa", 1, "4", "200 €"], ["Marc", 1, "4", "200 €"]]);
    expect(b.total).toBe("12");
    expect(b.progressPct).toBe("120.0");
    expect(b.rows[0]!.employeeName).toBe("Julie Martin");
    expect(b.warnings.join(" ")).toMatch(/non relié/);
  });

  it("CA HT et CA par heure (sans heures : Donnée manquante, classé après)", () => {
    const lines = [L("Julie", "Plat", "1", "300"), L("Marc", "Plat", "1", "500"), L("Léa", "Plat", "1", "100")];
    const servers = [
      { serverKey: "julie", label: "Julie", employeeId: "j", employeeName: "Julie", minutes: 120 },
      { serverKey: "marc", label: "Marc", employeeId: "m", employeeName: "Marc", minutes: 600 },
      { serverKey: "lea", label: "Léa", employeeId: "l", employeeName: "Léa", minutes: null },
    ];
    const ca = computeChallenge(def({ metric: "ca_ht", keywords: [], targetValue: null }), lines, servers);
    expect(ca.rows.map((r) => [r.label, r.rank, r.score])).toEqual([["Marc", 1, "500.00"], ["Julie", 2, "300.00"], ["Léa", 3, "100.00"]]);
    expect(ca.progressPct).toBeNull();
    const h = computeChallenge(def({ metric: "ca_heure", keywords: [] }), lines, servers);
    expect(h.rows.map((r) => [r.label, r.rank, r.score])).toEqual([["Julie", 1, "150.00"], ["Marc", 2, "50.00"], ["Léa", null, null]]);
    expect(h.total).toBeNull();
    expect(h.warnings.join(" ")).toMatch(/sans heures/);
    expect(scoreText("ca_heure", "150.00")).toMatch(/150,00\s€ \/ h/);
    expect(scoreText("quantite", null)).toBe("Donnée manquante");
  });

  it("ligne sans quantité comptée 1 et signalée ; aucune vente : avertissement ; état", () => {
    const b = computeChallenge(def(), [L("Julie", "Double", null, "8")], []);
    expect(b.rows[0]!.score).toBe("1");
    expect(b.warnings.join(" ")).toMatch(/sans quantité/);
    expect(computeChallenge(def(), [], []).warnings.join(" ")).toMatch(/Aucune vente/);
    expect(challengeState({ fromDay: "2026-12-01", toDay: "2026-12-31" }, "2026-11-30")).toBe("a_venir");
    expect(challengeState({ fromDay: "2026-12-01", toDay: "2026-12-31" }, "2026-12-31")).toBe("en_cours");
    expect(challengeState({ fromDay: "2026-12-01", toDay: "2026-12-31" }, "2027-01-01")).toBe("termine");
  });
});
