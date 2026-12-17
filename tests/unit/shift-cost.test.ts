import { describe, expect, it } from "vitest";
import { computeShiftCostStrip, type CostShift, type DayBudget } from "@/lib/finance";

// Données fictives uniquement.
const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
const E = "est";
const sh = (i: number, employeeId: string, date: string, minutes: number, startTime = "10:00"): CostShift => ({
  id: `s${i}`,
  employeeId,
  date,
  startTime,
  minutes,
});
const budget = (value: string): DayBudget => ({ value, source: "jour" });
const run = (shifts: CostShift[], extra: Partial<Parameters<typeof computeShiftCostStrip>[0]> = {}) =>
  computeShiftCostStrip({
    days,
    shifts,
    establishmentId: E,
    versions: [{ establishmentId: E, effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null }],
    employees: [
      { id: "eva", rate: "12", weeklyMinutes: 35 * 60 },
      { id: "tom", rate: "12", weeklyMinutes: 24 * 60 },
      { id: "xtra", rate: "15", weeklyMinutes: null },
    ],
    budgets: new Map(days.map((d) => [d, budget("1000")])),
    minProductivity: "60",
    maxCostPct: "25",
    ...extra,
  });

describe("FIN-PAYROLL-009 : coût des shifts, contrat et majorations", () => {
  it("temps plein 35 h : 45 h dans la semaine → 4 h à +10 %, 4 h à +20 %, 2 h à +50 %, sur les derniers jours", () => {
    // Eva : 9 h par jour du lundi au vendredi = 45 h.
    const r = run(days.slice(0, 5).map((d, i) => sh(i, "eva", d, 540)));
    expect(r.week.plannedMinutes).toBe(2700);
    expect(r.week.extraMinutes).toBe(600);
    // Brut : 35 × 12 + 4 × 13,2 + 4 × 14,4 + 2 × 18 = 420 + 52,8 + 57,6 + 36 = 566,40 ; × 1,4 = 792,96.
    expect(r.week.cost).toBe("792.96");
    expect(r.week.loaded).toBe(true);
    // Supp. : (52,8 + 57,6 + 36) × 1,4 = 204,96.
    expect(r.week.extraCost).toBe("204.96");
    // Lundi à mercredi : 27 h, pas de supp. ; jeudi : 36e heure → 1 h à +10 % ; vendredi : 9 h supp.
    expect(r.days[0]!.extraMinutes).toBe(0);
    expect(r.days[3]!.extraMinutes).toBe(60);
    expect(r.days[4]!.extraMinutes).toBe(540);
    expect(r.days[0]!.cost).toBe("151.20"); // 9 × 12 × 1,4
  });

  it("temps partiel 24 h : complémentaires +10 % jusqu'au dixième, +25 % au-delà", () => {
    // Tom : 30 h → 24 h normales, 2 h 24 à +10 %, 3 h 36 à +25 %.
    const r = run([sh(1, "tom", days[0]!, 900), sh(2, "tom", days[1]!, 900)]);
    // 24 × 12 = 288 ; 2,4 × 13,2 = 31,68 ; 3,6 × 15 = 54 → 373,68 brut ; × 1,4 = 523,152 → 523,15.
    expect(r.week.cost).toBe("523.15");
    expect(r.week.extraMinutes).toBe(360);
  });

  it("extra : majoré seulement au-delà de 35 h ; sans coefficient : brut ; sans taux : non valorisé", () => {
    const r = run([sh(1, "xtra", days[0]!, 480)], { versions: [] });
    expect(r.week.cost).toBe("120.00");
    expect(r.week.loaded).toBe(false);
    expect(r.warnings.join(" ")).toMatch(/coût affiché en brut/);
    const m = run([sh(1, "inconnu", days[0]!, 480)]);
    expect(m.week.cost).toBeNull();
    expect(m.week.missingRateMinutes).toBe(480);
  });
});

describe("FIN-PAYROLL-010 : heures max, productivité et % des ventes", () => {
  it("heures max = ventes ÷ productivité minimale ; dépassements signalés", () => {
    const r = run([sh(1, "eva", days[0]!, 1080), sh(2, "xtra", days[0]!, 600)]);
    const mon = r.days[0]!;
    expect(mon.maxMinutes).toBe(1000); // 1 000 ÷ 60 = 16 h 40
    expect(mon.plannedMinutes).toBe(1680);
    expect(mon.overHours).toBe(true);
    expect(mon.productivity).toBe("35.71"); // 1 000 ÷ 28 h
    expect(mon.underProductivity).toBe(true);
    // Eva 18 h × 12 × 1,4 = 302,40 ; extra 10 h × 15 × 1,4 = 210 → 512,40 → 51,24 %.
    expect(mon.cost).toBe("512.40");
    expect(mon.costPct).toBe("51.24");
    expect(mon.overCostPct).toBe(true);
    expect(r.week.budget).toEqual({ value: "7000.00", source: "jour" });
    expect(r.week.maxMinutes).toBe(7000);
  });

  it("sans ventes budgétées ni productivité minimale : « Donnée manquante », aucun dépassement inventé", () => {
    const r = run([sh(1, "eva", days[0]!, 480)], { budgets: new Map(), minProductivity: null, maxCostPct: null });
    expect(r.days[0]).toMatchObject({
      budget: null,
      maxMinutes: null,
      productivity: null,
      costPct: null,
      overHours: false,
      overCostPct: false,
    });
    expect(r.week.budget).toBeNull();
    expect(r.days[0]!.cost).toBe("134.40");
  });
});

describe("FIN-PAYROLL-012 : salaire mensuel ⇄ taux horaire", () => {
  it("heures payées 35 h, 39 h et 42 h ; conversion dans les deux sens", async () => {
    const { paidMonthlyHours, monthlyFromHourly, hourlyFromMonthly } = await import("@/lib/team/salary");
    expect(paidMonthlyHours("35")!.toDecimalPlaces(2).toFixed(2)).toBe("151.67");
    expect(paidMonthlyHours("39")!.toDecimalPlaces(2).toFixed(2)).toBe("170.73");
    expect(paidMonthlyHours("42")!.toDecimalPlaces(2).toFixed(2)).toBe("186.33");
    expect(paidMonthlyHours("24")!.toDecimalPlaces(2).toFixed(2)).toBe("104.00");
    expect(monthlyFromHourly("12", "35")).toBe("1820.00");
    expect(monthlyFromHourly("12", "39")).toBe("2048.80"); // 12 × 170,7333
    expect(hourlyFromMonthly("2048.80", "39")).toBe("12.0000");
    expect(hourlyFromMonthly("1801.80", "35")).toBe("11.8800");
    expect(paidMonthlyHours("0")).toBeNull();
    expect(monthlyFromHourly("abc", "35")).toBeNull();
  });

  it("contrat 39 h : les 4 heures au-delà de 35 h sont majorées mais ne sont pas des heures supp.", () => {
    const r = run(
      days.slice(0, 4).map((d, i) => sh(i, "k39", d, 585)),
      { employees: [{ id: "k39", rate: "12", weeklyMinutes: 39 * 60 }] },
    );
    // 39 h : 35 × 12 + 4 × 13,2 = 472,80 brut ; × 1,4 = 661,92.
    expect(r.week.cost).toBe("661.92");
    expect(r.week.extraMinutes).toBe(0);
    expect(r.week.extraCost).toBeNull();
  });
});

describe("v0.361 : objectif « heures max de la semaine »", () => {
  it("le max de la semaine est le plus petit entre ventes ÷ productivité minimale et l'objectif ; les jours ne changent pas", () => {
    const shifts = days.slice(0, 5).map((d, i) => sh(i, "eva", d, 540));
    const sans = run(shifts);
    expect(sans.week.maxMinutes).toBe(7000); // 7 000 € ÷ 60 €/h = 116h40
    const r = run(shifts, { maxWeekMinutes: 40 * 60 });
    expect(r.week).toMatchObject({ maxMinutes: 2400, overHours: true });
    expect(r.days[0]!.maxMinutes).toBe(1000);
    const seul = run(shifts, { maxWeekMinutes: 50 * 60, minProductivity: null });
    expect(seul.week).toMatchObject({ maxMinutes: 3000, overHours: false });
  });
});
