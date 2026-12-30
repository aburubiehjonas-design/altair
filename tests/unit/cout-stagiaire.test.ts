import { describe, expect, it } from "vitest";
import { computePayrollEstimate, computePayrollTracking, type PayrollDayInput } from "@/lib/finance";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";
import { internChargedRate } from "@/lib/team/internships";

// Données fictives. Un stagiaire n'a ni congés payés provisionnés, ni cotisations sous la franchise (C02-311).
const E = "est-a";
const jour = "2026-11-02";
const period = { from: jour, to: jour };
const versions = [{ establishmentId: E, effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null }];
const eva = { employeeId: "eva", rate: "12" };
const stagiaire = (rate: string) => ({
  employeeId: "ines",
  rate,
  flatRate: true,
  noLeave: true,
  internCharged: internChargedRate({ kind: "stage" }, rate, jour),
});
type Personne = { employeeId: string; rate: string; flatRate?: boolean; internCharged?: string; noLeave?: boolean };

const estimation = (gens: Personne[]) => {
  const e = computePayrollEstimate({
    period,
    establishmentIds: [E],
    days: gens.map((g): PayrollDayInput => ({
      ...g,
      establishmentId: E,
      date: jour,
      minutes: 420,
      method: "validated",
      rateMethod: "hourly",
      contractWeeklyMinutes: 35 * 60,
    })),
    versions,
    payrollCharges: [],
    notes: [],
    withDetail: false,
    isDemo: false,
  });
  return [e.grossHt.value, e.loadedHt.value];
};
const suivi = (gens: Personne[]) => {
  const t = computePayrollTracking({
    period,
    today: jour,
    planned: gens.map((g) => ({ ...g, establishmentId: E, team: "Salle", date: jour, minutes: 420, published: true })),
    actual: [],
    versions,
    salesByDay: new Map(),
    threshold: null,
    pendingClock: 0,
    isDemo: false,
  });
  return [t.plannedGross.value, t.plannedLoaded.value];
};
const planning = (gens: Personne[]) =>
  computeShiftCostStrip({
    days: [jour],
    establishmentId: E,
    versions,
    shifts: gens.map((g, i) => ({
      id: `s${i}`,
      employeeId: g.employeeId,
      date: jour,
      startTime: "10:00",
      minutes: 420,
    })),
    employees: gens.map((g) => ({ ...g, id: g.employeeId, weeklyMinutes: 35 * 60 })),
    budgets: new Map(),
    minProductivity: null,
    maxCostPct: null,
  }).week.cost;

describe("coût estimé d'un stagiaire", () => {
  it("part soumise aux cotisations : rien sous la franchise, le dépassement seul au-dessus", () => {
    expect(internChargedRate({ kind: "stage" }, "4.5", "2026-06-01")).toBe("0");
    expect(internChargedRate({ kind: "stage" }, "4.5", "2025-06-01")).toBe("0.15");
    expect(internChargedRate({ kind: "stage" }, "6", "2026-06-01")).toBe("1.5");
    // Année pas encore connue : la dernière franchise publiée.
    expect(internChargedRate({ kind: "stage" }, "6", "2031-06-01")).toBe("1.5");
    expect(internChargedRate({ kind: "apprentissage" }, "6", "2026-06-01")).toBeUndefined();
    expect(internChargedRate({ kind: "stage" }, null, "2026-06-01")).toBeUndefined();
    expect(internChargedRate(null, "6", "2026-06-01")).toBeUndefined();
  });

  it("gratification minimale : 7 h × 4,50 € = 31,50 €, brut et chargé, dans les trois calculs", () => {
    const seul = [stagiaire("4.5")];
    expect(estimation(seul)).toEqual(["31.50", "31.50"]);
    expect(suivi(seul)).toEqual(["31.50", "31.50"]);
    expect(planning(seul)).toBe("31.50");
  });

  it("gratification plus haute : 7 h × 6 € = 42 €, plus 40 % de 10,50 €", () => {
    const seul = [stagiaire("6")];
    expect(estimation(seul)).toEqual(["42.00", "46.20"]);
    expect(suivi(seul)).toEqual(["42.00", "46.20"]);
    expect(planning(seul)).toBe("46.20");
  });

  it("dirigeant non salarié : chargé, sans congés payés (C02-315)", () => {
    // 7 h × 20 € = 140 € ; × 1,40 = 196 €.
    const seul = [{ employeeId: "max", rate: "20", flatRate: true, noLeave: true }];
    expect(estimation(seul)).toEqual(["140.00", "196.00"]);
    expect(suivi(seul)).toEqual(["140.00", "196.00"]);
  });

  it("le salarié à côté garde ses congés payés et ses charges", () => {
    // Eva : 84 € + 10 % = 92,40 € ; × 1,40 = 129,36 €.
    const deux = [eva, stagiaire("4.5")];
    expect(estimation(deux)).toEqual(["123.90", "160.86"]);
    expect(suivi(deux)).toEqual(["123.90", "160.86"]);
    // Le planning ne provisionne pas les congés : 84 × 1,40 + 31,50.
    expect(planning(deux)).toBe("149.10");
  });
});
