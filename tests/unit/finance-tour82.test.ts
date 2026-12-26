import { describe, expect, it } from "vitest";
import {
  computePayrollEstimate,
  computePayrollTracking,
  type PayrollBonusInput,
  type PayrollDayInput,
} from "@/lib/finance";

// Audit 360° chantier 19, tour 82. Données fictives uniquement.
const E = "est-a",
  B = "est-b";
const H = 60;
const versions = [E, B].map((establishmentId) => ({
  establishmentId,
  effectiveFrom: "2026-01-01",
  employerChargePct: "40",
  sourceNote: null,
}));
const day = (date: string, hours: number, over: Partial<PayrollDayInput> = {}): PayrollDayInput => ({
  establishmentId: E,
  employeeId: "eva",
  date,
  minutes: hours * H,
  method: "validated",
  rate: "12",
  rateMethod: "hourly",
  contractWeeklyMinutes: 35 * H,
  ...over,
});
const month = (m: string, last: number) => ({ from: `2026-${m}-01`, to: `2026-${m}-${last}` });
const OCT = month("10", 31),
  NOV = month("11", 30);
/** 9 h du lundi 26 au vendredi 30 octobre, puis 5 h le dimanche 1er novembre. */
const WEEK = [...["26", "27", "28", "29", "30"].map((d) => day(`2026-10-${d}`, 9)), day("2026-11-01", 5)];

const estimate = (
  days: PayrollDayInput[],
  period: { from: string; to: string },
  bonuses: PayrollBonusInput[] = [],
  over: Partial<Parameters<typeof computePayrollEstimate>[0]> = {},
) => {
  const inside = (d: PayrollDayInput) => d.date >= period.from && d.date <= period.to;
  return computePayrollEstimate({
    period,
    establishmentIds: [E],
    days: days.filter(inside),
    contextDays: days.filter((d) => !inside(d)),
    bonuses,
    paidLeavePct: "0",
    versions,
    payrollCharges: [],
    notes: [],
    withDetail: false,
    isDemo: false,
    ...over,
  });
};
const tracked = (days: PayrollDayInput[], period: { from: string; to: string }) =>
  computePayrollTracking({
    period,
    today: "2026-12-26",
    planned: [],
    actual: days.map((d) => ({ ...d, team: "Salle", method: "validated" as const })),
    versions,
    salesByDay: null,
    threshold: null,
    pendingClock: 0,
    paidLeavePct: "0",
    isDemo: false,
  });

describe("C19-246 : une heure majorée compte le jour où elle est faite, partout", () => {
  it("semaine coupée par la fin du mois : chaque mois garde ses heures majorées", () => {
    // Octobre : 45 h = 540 € + 4 h à 10 %, 4 h à 20 % et 2 h à 50 % (2,2 h × 12 = 26,40 €). Novembre : 5 h à +50 % = 90 €.
    expect(estimate(WEEK, OCT).grossHt.value).toBe("566.40");
    expect(estimate(WEEK, NOV).grossHt.value).toBe("90.00");
    expect(estimate(WEEK, { from: OCT.from, to: NOV.to }).grossHt.value).toBe("656.40");
  });

  it("Masse salariale donne le même montant, mois par mois et jour par jour", () => {
    for (const p of [OCT, NOV, ...WEEK.map((d) => ({ from: d.date, to: d.date }))]) {
      expect(tracked(WEEK, p).actualGross.value).toBe(estimate(WEEK, p).grossHt.value);
      expect(tracked(WEEK, p).actualLoaded.value).toBe(estimate(WEEK, p).loadedHt.value);
    }
  });

  it("des heures ajoutées ensuite ne changent plus un mois déjà passé", () => {
    expect(estimate(WEEK.slice(0, 5), OCT).grossHt.value).toBe(estimate(WEEK, OCT).grossHt.value);
  });

  it("même jour dans deux restaurants d'une société : partagé au prorata, somme égale à la semaine", () => {
    const days = [
      ...["02", "03", "04", "05"].map((d) => day(`2026-11-${d}`, 9)),
      day("2026-11-06", 4),
      day("2026-11-06", 2, { establishmentId: B }),
    ];
    const r = estimate(days, NOV, [], { establishmentIds: [E, B], companyOf: { [E]: "c", [B]: "c" } });
    // 36 h : 1 h à 10 % jeudi. Vendredi, de 36 h à 42 h : 3 h à 10 % et 3 h à 20 % = 0,9 h, dont 4/6 et 2/6.
    expect(r.byEstablishment.map((x) => x.grossHt.value)).toEqual(["488.40", "27.60"]);
    expect(r.byEstablishment.map((x) => x.overtime.ot20)).toEqual([2 * H, H]);
  });
});

describe("C19-247 : prime versée un jour sans aucune heure", () => {
  const bonus: PayrollBonusInput = { establishmentId: E, employeeId: "eva", date: "2026-11-10", amountGross: "100" };
  const only = { from: "2026-11-10", to: "2026-11-10" };

  it("elle compte ce jour-là, comme dans le total du mois", () => {
    const r = estimate([day("2026-11-03", 7)], only, [bonus]);
    expect([r.grossHt.value, r.loadedHt.value]).toEqual(["100.00", "140.00"]);
    expect(r.expenses.map((x) => [x.periodStart, x.amountHt])).toEqual([["2026-11-10", "140"]]);
    expect(estimate([day("2026-11-03", 7)], NOV, [bonus]).loadedHt.value).toBe("257.60"); // (84 + 100) × 1,4
  });

  it("sans coefficient ce jour-là : donnée manquante, jamais un total sans la prime", () => {
    const late = [{ ...versions[0]!, effectiveFrom: "2026-11-11" }];
    const r = estimate([day("2026-11-12", 7)], NOV, [bonus], { versions: late });
    expect(r.grossHt.value).toBe("184.00");
    expect(r.loadedHt.value).toBeNull();
    expect(r.byEstablishment[0]!.warnings.join(" ")).toContain("Prime versée avant toute version du coefficient");
  });

  it("un seul salarié concerné : montant non communiqué à qui n'a pas le droit", () => {
    const r = estimate([], only, [bonus], { confidential: true });
    expect([r.grossHt.value, r.loadedHt.value, r.confidential]).toEqual([null, null, true]);
  });
});
