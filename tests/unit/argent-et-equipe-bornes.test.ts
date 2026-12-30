import { describe, expect, it } from "vitest";
import {
  computeOperatingResult,
  computePayrollTracking,
  computeShiftCostStrip,
  dishProfits,
  D,
  Money,
  type Figure,
  type ProfitLine,
} from "@/lib/finance";
import { coefficientRetenu, etat } from "@/lib/finance/payroll-cost-fiche";
import { goodsHt } from "@/lib/finance/purchases-check";
import { versionAt } from "@/lib/finance/recipe-versions";
import { premiumSegments } from "@/lib/finance/shift-cost";
import { computeRecipeCost } from "@/lib/finance/stock";
import { simulateHire, simulateSecondSite, type StrategyBase } from "@/lib/finance/strategy";
import { monthPeriod } from "@/lib/finance/fixed-charges";
import { apprenticeShare } from "@/lib/team/apprentice-pay";
import { productivityOf } from "@/lib/team/auto-planning-habitudes";
import type { AutoPlanningInput } from "@/lib/team/auto-planning";
import { minutesAfterMidnight, nightMinutesBetween } from "@/lib/team/day-hours";
import { addDays, reviewsDue } from "@/lib/team/development";
import { openFileData } from "@/lib/team/file-crypt";
import { holidayYears, nightYear } from "@/lib/team/holiday-rights";
import { hostWarnings, type OtherInternship } from "@/lib/team/internships";
import { belowSmic } from "@/lib/team/minimum-wage";
import { detectPeriod } from "@/lib/team/payslip-split";

/** Bornes de l'argent et de l'équipe : attendus calculés à la main (chantier 12, tour 162). */
describe("argent", () => {
  it("majorations d'un temps plein : 35 h, 39 h, 43 h, sans coupe en plus", () => {
    expect(premiumSegments(34 * 60, 44 * 60, 35 * 60)).toEqual([
      { minutes: 60, pct: "0", extra: false },
      { minutes: 240, pct: "10", extra: true },
      { minutes: 240, pct: "20", extra: true },
      { minutes: 60, pct: "50", extra: true },
    ]);
  });

  it("coût des shifts : rien à signaler quand tout est renseigné, chaque manque est dit", () => {
    const days = ["2026-11-30"];
    const run = (o: Partial<Parameters<typeof computeShiftCostStrip>[0]> = {}) =>
      computeShiftCostStrip({
        days,
        shifts: [{ id: "s", employeeId: "eva", date: days[0]!, startTime: "10:00", minutes: 480 }],
        establishmentId: "e",
        versions: [{ establishmentId: "e", effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null }],
        employees: [{ id: "eva", rate: "12", weeklyMinutes: 2100 }],
        budgets: new Map([[days[0]!, { value: "1000", source: "jour" }]]),
        minProductivity: "60",
        maxCostPct: "25",
        ...o,
      }).warnings;
    expect(run()).toEqual([]);
    expect(run({ minProductivity: null })).toEqual([expect.stringContaining("Productivité minimale non renseignée")]);
    const oneMinute = { id: "s", employeeId: "inconnu", date: days[0]!, startTime: "10:00", minutes: 1 };
    expect(run({ shifts: [oneMinute] })).toEqual([expect.stringContaining("sans taux horaire")]);
  });

  it("achats de marchandises : nourriture et boissons, rien d'autre", () => {
    const c = (category: string, amountHt: string) => ({ category, amountHt });
    expect(goodsHt([c("food", "100"), c("beverage", "20.50"), c("rent", "900")])).toBe("120.50");
    expect(goodsHt([c("rent", "900")])).toBeNull();
  });

  it("coût des marchandises : seuls les achats décident du statut et des preuves", () => {
    const exp = (category: "food" | "beverage" | "rent", status: "real_validated" | "forecast") => ({
      id: `e-${category}`,
      category,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "100",
      status,
    });
    const cost = (expenses: ReturnType<typeof exp>[]) =>
      computeOperatingResult({
        period: { from: "2026-11-01", to: "2026-11-30" },
        now: "2026-11-27T12:00:00.000Z",
        isDemo: false,
        lastSyncAt: null,
        sales: [],
        expenses,
      }).costOfGoods;
    const real = cost([exp("food", "real_validated"), exp("beverage", "real_validated"), exp("rent", "forecast")]);
    expect(real).toMatchObject({ value: "200.00", status: "estimated" });
    expect(cost([exp("food", "forecast"), exp("beverage", "real_validated")]).status).toBe("forecast");
    expect(cost([exp("food", "real_validated"), exp("beverage", "forecast")]).status).toBe("forecast");
  });

  it("une recette sans portion est refusée", () => {
    for (const portions of ["0", "-1"])
      expect(() => computeRecipeCost([], portions, null, "0.10")).toThrow("Le nombre de portions doit être positif.");
  });

  it("deux versions de fiche le même jour : la plus récente, dans les deux ordres", () => {
    const v = (version: number, effectiveFrom: string | null) => ({ version, effectiveFrom });
    const [a, b] = [v(1, "2026-11-01"), v(2, "2026-11-01")];
    expect(versionAt([a, b], "2026-11-01")).toBe(b);
    expect(versionAt([b, a], "2026-11-01")).toBe(b);
    expect(versionAt([v(1, null), b], "2026-10-31")!.version).toBe(1);
  });

  it("février 2000 a 29 jours, février 2100 en a 28", () => {
    expect(monthPeriod("2000-02").to).toBe("2000-02-29");
    expect(monthPeriod("2100-02").to).toBe("2100-02-28");
  });

  it("plats sans coût : par ordre alphabétique, après les autres, dans tous les ordres de départ", () => {
    const f = (value: string | null) => ({ value }) as Figure;
    const day = {
      revenueHt: f("1000"),
      costOfGoods: f("300"),
      payroll: f("350"),
      otherCharges: f("150"),
      profitBeforeTax: f("200"),
      tax: f("30"),
      profitAfterTax: f("170"),
      netMargin: f(null),
    } as ProfitLine;
    const dish = (label: string, cost: string | null) => ({
      key: label,
      label,
      group: null,
      quantity: new D(1),
      revenueHt: Money.of("10"),
      unitCost: cost === null ? null : Money.of(cost),
    });
    const [a, m, z] = [dish("Ananas", null), dish("Mangue", "2"), dish("Zeste", null)];
    for (const list of [
      [a, m, z],
      [z, m, a],
      [m, a, z],
      [z, a, m],
    ])
      expect(dishProfits(list as never, day).rows.map((r) => r.label)).toEqual(["Mangue", "Ananas", "Zeste"]);
  });

  it("simulations : consigne sans salaire, aucune avec ; part de remboursement écrite telle quelle", () => {
    const base = {
      period: { from: "2026-09-01", to: "2026-11-30" },
      months: 3,
      revenueHt: "300000",
      covers: 12000,
      revenueStatus: "real_validated",
      chargesByCategory: [{ category: "payroll", amountHt: "90000" }],
      employerChargePct: "40",
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-01T00:00:00Z",
    } as unknown as StrategyBase;
    const ask = "Indiquez un salaire brut mensuel, ou un taux horaire et des heures par semaine.";
    const texts = (r: unknown) => JSON.stringify(r);
    expect(texts(simulateHire(base, {}))).toContain(ask);
    expect(texts(simulateHire(base, { grossMonthly: "2000" }))).not.toContain(ask);
    expect(texts(simulateSecondSite(base, { repaymentSharePct: "50" }))).toContain(
      "une mensualité de 50 % du résultat",
    );
  });

  it("productivité du suivi : seuls les jours complets et confirmés comptent", () => {
    const period = { from: "2026-11-02", to: "2026-11-08" };
    const actual = (date: string, minutes: number) => ({
      establishmentId: "e",
      employeeId: "eva",
      team: "Salle",
      date,
      minutes,
      rate: "12",
      method: "validated" as const,
    });
    const r = computePayrollTracking({
      period,
      today: "2026-11-08",
      planned: [],
      actual: [actual("2026-11-02", 480), actual("2026-11-03", 300)],
      versions: [],
      salesByDay: new Map([
        ["2026-11-02", "800"],
        ["2026-11-04", "500"],
      ]),
      threshold: null,
      pendingClock: 0,
      paidLeavePct: "0",
      isDemo: false,
      now: "2026-11-08T12:00:00.000Z",
    });
    expect(r.productivityBase).toMatchObject({ minutes: 480, days: 1 });
    expect(Number(r.productivityBase.salesHt)).toBe(800);
  });

  it("masse salariale : fiabilité dès une minute prévue, et coefficient de la dernière version utilisée", () => {
    const h = (planning: number) => ({
      hours: { planning },
      missing: new Map(),
      valued: 60,
      monthlyConverted: 0,
      noCoefMinutes: 0,
      usedVersions: new Map([
        ["a", { effectiveFrom: "2026-02-01", employerChargePct: "42", sourceNote: null, establishmentId: "e" }],
      ]),
    });
    const measures = (planning: number) =>
      ({
        h: h(planning),
        maj: { overtime: { complementary: 0, ot10: 0, ot20: 0, ot50: 0 } },
        p: { bonusTotal: new D(0), bonusWithoutCoef: false },
      }) as unknown as Parameters<typeof etat>[1];
    const place = { est: "e", note: undefined } as unknown as Parameters<typeof etat>[0];
    expect(etat(place, measures(0)).grossRel).toBe("high");
    expect(etat(place, measures(1)).grossRel).toBe("medium");
    const context = {
      period: { from: "2026-01-01", to: "2026-01-31" },
      base: {},
      input: { versions: [] },
    } as unknown as Parameters<typeof coefficientRetenu>[0];
    const r = coefficientRetenu(context, place, measures(0), etat(place, measures(0)));
    expect(JSON.stringify(r)).toContain('"value":"42.00"');
  });
});

describe("équipe", () => {
  it("dates : un jour de plus avance, un jour de moins recule", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("deuxième état des lieux : 8 ans après le premier, pas avant", () => {
    const done = { id: "r", kind: "etat_des_lieux", status: "realise", doneOn: "2018-06-01", scheduledOn: null };
    const kinds = (today: string) => reviewsDue("2010-06-01", [done], today).find((r) => r.kind === "etat_des_lieux");
    expect(kinds("2025-06-01")).toMatchObject({
      dueOn: "2026-06-01",
      basis: "8 ans après le dernier (01/06/2018)",
      late: false,
    });
    expect(kinds("2025-05-31")).toBeUndefined();
  });

  it("apprenti : la grille vaut dès le premier jour, celui du contrat et celui de l'avenant", () => {
    expect(apprenticeShare("2025-08-01", "2008-01-15", "2025-08-01")).toEqual({
      pct: 35,
      year: 1,
      label: "moins de 18 ans, 1re année",
    });
    expect(apprenticeShare("2025-07-31", "2008-01-15", "2025-08-01")).toBeNull();
    expect(apprenticeShare("2025-08-02", "2008-01-15", "2025-08-01")).toBeNull();
  });

  it("taux horaire à zéro : le salaire mensuel est contrôlé à sa place", () => {
    const c = { kind: "cdi", hourlyRateGross: "0", weeklyHours: "35" };
    expect(belowSmic({ ...c, monthlyGross: "2500" }, null, "2026-11-01")).toBeNull();
    // 1 000 × 12 ÷ 52 ÷ 35 = 6,59 €.
    expect(belowSmic({ ...c, monthlyGross: "1000" }, null, "2026-11-01")!.rate).toBe("6.59");
  });

  it("productivité visée à zéro : celle des semaines passées", () => {
    const input = {
      targetProductivityHt: "0",
      history: [],
      historyRevenueHt: "600",
      historyRevenueMinutes: 600,
    } as unknown as AutoPlanningInput;
    expect(productivityOf(input)).toEqual({ value: "60.00", source: "habituelle" });
    expect(productivityOf({ ...input, targetProductivityHt: "75" })).toEqual({ value: "75.00", source: "parametre" });
  });

  it("service de 24 h : la partie après minuit et la nuit comptent", () => {
    expect(minutesAfterMidnight("08:00", "08:00")).toBe(480);
    expect(minutesAfterMidnight("08:00", "08:01")).toBe(0);
    expect(nightMinutesBetween("08:00", "08:00")).toBe(540);
  });

  it("ancien fichier non chiffré : rendu tel quel", () => {
    expect(openFileData(new Uint8Array([1, 2, 3])).equals(Buffer.from([1, 2, 3]))).toBe(true);
  });

  it("mois de paie : la période écrite l'emporte sur une autre mention", () => {
    expect(detectPeriod("Période du 01/10/2026 au 31/10/2026. Paie de 11/2026")).toBe("2026-10");
    expect(detectPeriod("Paie de 11/2026")).toBe("2026-11");
  });

  it("stagiaires : le dernier jour de l'un et le premier de l'autre se croisent", () => {
    const other = (employeeId: string, startDate: string, endDate: string): OtherInternship => ({
      employeeId,
      startDate,
      endDate,
      position: "Cuisine",
      tutor: null,
      sameEstablishment: false,
    });
    const mine = { employeeId: "moi", startDate: "2026-03-01", endDate: "2026-04-30", position: "Salle", tutor: null };
    const next = [other("b", "2026-03-10", "2026-04-10"), other("c", "2026-03-10", "2026-04-10")];
    expect(hostWarnings(mine, [other("a", "2026-03-01", "2026-03-10"), ...next], 10)).toEqual([
      expect.stringContaining("4 stagiaires en même temps"),
    ]);
    expect(hostWarnings(mine, [other("a", "2026-03-01", "2026-03-09"), ...next], 10)).toEqual([]);
  });

  const cdi = (startDate: string, endDate: string | null = null) => ({
    kind: "cdi",
    startDate,
    endDate,
    weeklyHours: "35",
  });
  it("récupération de férié : jusqu'au 30 juin pour l'année d'avant, dès le 1er juillet pour l'année en cours", () => {
    const year = (date: string) =>
      holidayYears({
        contracts: [cdi("2020-01-01")],
        absences: [{ date, kind: "recup_ferie", part: "journee" }],
        worked: new Set(["2025-07-14", "2026-05-01", "2026-05-08"]),
        missed: new Set(),
        plannedWeeks: new Set(),
        today: "2026-12-01",
      });
    expect([year("2026-06-30").previous.takenHalves, year("2026-06-30").current.takenHalves]).toEqual([2, 0]);
    expect([year("2026-07-01").previous.takenHalves, year("2026-07-01").current.takenHalves]).toEqual([0, 2]);
  });

  it("travail de nuit : deux contrats qui se suivent au 1er janvier couvrent toute l'année", () => {
    const flat = (first: string) =>
      nightYear({
        days: [{ date: "2026-05-04", minutes: 20000, nightMin: 280 * 60 }],
        contracts: [cdi("2025-01-01", first), cdi("2026-01-02")],
        absences: [],
        today: "2026-12-31",
      }).flat;
    expect(flat("2026-01-01")).toBe(true);
    expect(flat("2025-12-31")).toBe(false);
  });
});
