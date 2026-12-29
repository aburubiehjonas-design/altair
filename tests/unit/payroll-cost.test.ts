import { describe, expect, it } from "vitest";
import { chooseDayMinutes, type DayShift } from "@/lib/team/day-hours";
import { hourlyRate, hourlyRateWithMethod } from "@/lib/team/planning";
import {
  Money,
  computeOperatingResult,
  computePayrollEstimate,
  detectPayrollOverlap,
  eachDay,
  premiumMinutePct,
  toDecimal,
  type ChargeRateVersion,
  type ExpenseForDedup,
  type PayrollDayInput,
  type SaleInput,
} from "@/lib/finance";

// Données fictives uniquement.
const period = { from: "2026-11-01", to: "2026-11-30" };
const now = "2026-11-29T12:00:00.000Z";
const E = "est-a",
  F = "est-b";

const shift = (over: Partial<DayShift> = {}): DayShift => ({
  startTime: "10:00",
  endTime: "17:00",
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: null,
  ...over,
});
const ev = (kind: string, hhmm: string, status = "ok") => ({
  kind,
  at: new Date(`2026-11-02T${hhmm}:00+01:00`),
  status,
});
const day = (date: string, minutes: number, over: Partial<PayrollDayInput> = {}): PayrollDayInput => ({
  establishmentId: E,
  employeeId: "eva",
  date,
  minutes,
  method: "validated",
  rate: "12",
  rateMethod: "hourly",
  contractWeeklyMinutes: 35 * 60,
  ...over,
});
const v = (effectiveFrom: string, pct: string | null, est = E): ChargeRateVersion => ({
  establishmentId: est,
  effectiveFrom,
  employerChargePct: pct,
  sourceNote: pct ? "Taux du cabinet (fictif)" : null,
});
// Mécanique de base sans provision de congés payés (paidLeavePct "0") ; la provision, les majorations et les primes
// (FIN-011) ont leurs propres tests plus bas.
const estimate = (
  days: PayrollDayInput[],
  versions: ChargeRateVersion[],
  extra: Partial<Parameters<typeof computePayrollEstimate>[0]> = {},
) =>
  computePayrollEstimate({
    period,
    establishmentIds: [E],
    days,
    versions,
    payrollCharges: [],
    notes: [],
    withDetail: false,
    isDemo: false,
    now,
    paidLeavePct: "0",
    ...extra,
  });
const charge = (
  id: string,
  from: string,
  to: string,
  ht: string,
  decision: ExpenseForDedup["decision"] = null,
  status: ExpenseForDedup["status"] = "real_unvalidated",
): ExpenseForDedup => ({
  id,
  establishmentId: E,
  category: "payroll",
  periodStart: from,
  periodEnd: to,
  amountHt: ht,
  status,
  supplier: null,
  decision,
  label: "Paie novembre",
});
const sale = (date: string, ht: string): SaleInput => ({
  id: `s-${date}`,
  businessDate: date,
  amountHt: ht,
  amountTtc: ht,
  covers: 1,
  status: "real_unvalidated",
  batchId: "b1",
});

describe("FIN-PAYROLL-001 : heures retenues par jour", () => {
  it("shifts tous validés > pointages ok > planning publié ; brouillon non compté", () => {
    const validated = shift({
      validatedAt: new Date(),
      actualStart: "10:00",
      actualEnd: "18:00",
      actualBreakMinutes: 30,
    });
    expect(
      chooseDayMinutes([validated], [ev("in", "09:00"), ev("out", "20:00")], {
        plannedFallback: "published",
        published: true,
      }),
    ).toMatchObject({ minutes: 450, method: "validated" });
    expect(
      chooseDayMinutes([shift()], [ev("in", "10:00"), ev("out", "17:30")], {
        plannedFallback: "published",
        published: false,
      }),
    ).toMatchObject({ minutes: 450, method: "clock" });
    expect(chooseDayMinutes([shift()], [], { plannedFallback: "published", published: true })).toMatchObject({
      minutes: 420,
      method: "planning",
      draftMinutes: 0,
    });
    expect(chooseDayMinutes([shift()], [], { plannedFallback: "published", published: false })).toMatchObject({
      minutes: 0,
      method: null,
      draftMinutes: 420,
    });
    // Préparation de paie : le planning est repris même non publié (comportement inchangé).
    expect(chooseDayMinutes([shift()], [], { plannedFallback: "any" })).toMatchObject({
      minutes: 420,
      method: "planning",
    });
  });
  it("journée en coupure en partie validée (audit ChatGPT PEO-10) : réel validé + prévu du reste, signalée", () => {
    const lunch = shift({ validatedAt: new Date(), actualStart: "10:00", actualEnd: "14:30", actualBreakMinutes: 0 });
    const dinner = shift({ startTime: "18:00", endTime: "22:00", breakMinutes: 0 });
    const h = chooseDayMinutes([lunch, dinner], [], { plannedFallback: "any" });
    expect(h).toMatchObject({ minutes: 270 + 240, method: "planning", partial: true });
    // Avec des pointages de toute la journée : ils passent avant le mélange.
    expect(
      chooseDayMinutes(
        [lunch, dinner],
        [ev("in", "10:00"), ev("out", "14:00"), ev("in", "18:00"), ev("out", "22:30")],
        {
          plannedFallback: "any",
        },
      ),
    ).toMatchObject({ minutes: 240 + 270, method: "clock", partial: true });
  });
  it("pointages « à valider » ignorés et comptés ; non venu validé = 0", () => {
    const h = chooseDayMinutes([shift()], [ev("in", "10:00", "a_valider"), ev("out", "17:00", "a_valider")], {
      plannedFallback: "published",
      published: true,
    });
    expect(h).toMatchObject({ minutes: 420, method: "planning", pendingClock: 2 });
    expect(
      chooseDayMinutes([shift({ validatedAt: new Date(), noShow: true })], [], {
        plannedFallback: "published",
        published: true,
      }),
    ).toMatchObject({ minutes: 0, method: "validated" });
  });
});

describe("FIN-PAYROLL-001 : taux horaire du contrat", () => {
  it("taux horaire, salaire mensuel converti (35 h), aucun", () => {
    expect(hourlyRateWithMethod({ hourlyRateGross: "12.5000", monthlyGross: "3000", weeklyHours: "35" })).toMatchObject(
      { method: "hourly" },
    );
    const m = hourlyRateWithMethod({ hourlyRateGross: null, monthlyGross: "1801.80", weeklyHours: "35" })!;
    expect(m.method).toBe("monthly_converted");
    // 1 801,80 ÷ (35 × 52 ÷ 12 = 151,6667) = 11,88
    expect(m.rate.toDecimalPlaces(4).toFixed(4)).toBe("11.8800");
    expect(hourlyRate({ hourlyRateGross: null, monthlyGross: "1801.80", weeklyHours: "35" })!.equals(m.rate)).toBe(
      true,
    );
    expect(hourlyRateWithMethod({ hourlyRateGross: null, monthlyGross: null, weeklyHours: "35" })).toBeNull();
    expect(hourlyRateWithMethod({ hourlyRateGross: null, monthlyGross: "2000", weeklyHours: null })).toBeNull();
    expect(hourlyRateWithMethod(null)).toBeNull();
  });
  it("les flottants sont refusés par le moteur de masse salariale (taux et coefficient)", () => {
    expect(() => toDecimal(0.1)).toThrow(/flottants/);
    expect(() =>
      estimate([day("2026-11-02", 60, { rate: 12.5 as unknown as string })], [v("2026-01-01", "42")]),
    ).toThrow(/flottants/);
    expect(() =>
      estimate([day("2026-11-02", 60)], [{ ...v("2026-01-01", "42"), employerChargePct: 42.5 as unknown as string }]),
    ).toThrow(/flottants/);
  });
});

describe("FIN-PAYROLL-002 : masse salariale chargée", () => {
  it("brut × (1 + coefficient), une charge synthétique par suite de jours, statut estimé", () => {
    const p = estimate([day("2026-11-02", 420), day("2026-11-03", 420)], [v("2026-01-01", "42")]);
    expect(p.grossHt).toMatchObject({ value: "168.00", status: "estimated", reliability: "high" });
    expect(p.loadedHt).toMatchObject({ value: "238.56", status: "estimated" });
    expect(p.loadedHt.warnings.join(" ")).toMatch(/à valider par l'expert-comptable/i);
    expect(p.loadedHt.warnings).toContain(
      "Estimation de gestion : ne remplace ni les bulletins de paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.",
    );
    expect(p.expenses).toEqual([
      {
        id: `masse:${E}:2026-11-02:2026-11-03`,
        source: "payroll_estimate",
        establishmentId: E,
        category: "payroll",
        periodStart: "2026-11-02",
        periodEnd: "2026-11-03",
        amountHt: "238.56",
        status: "estimated",
      },
    ]);
    expect(p.byEstablishment[0]!.coefficient).toMatchObject({ value: "42.00", status: "estimated" });
    expect(p.injected).toBe(true);
  });

  it("deux versions du coefficient dans la fenêtre : appliquées jour par jour", () => {
    const p = estimate([day("2026-11-02", 60), day("2026-11-20", 60)], [v("2026-01-01", "40"), v("2026-11-15", "50")]);
    // 12 × 1,40 + 12 × 1,50 = 34,80
    expect(p.loadedHt.value).toBe("34.80");
    expect(p.byEstablishment[0]!.coefficient.value).toBe("50.00");
    expect(p.byEstablishment[0]!.warnings.join(" ")).toMatch(
      /Coefficients différents sur la période : 40 % à partir du 01\/01\/2026, 50 % à partir du 15\/11\/2026/,
    );
  });

  it("même taux enregistré deux fois : aucun « coefficients différents » (C11-195)", () => {
    const jours = [day("2026-11-02", 60), day("2026-11-20", 60)];
    const p = estimate(jours, [v("2026-01-01", "31"), v("2026-11-15", "31.00")]);
    expect(p.byEstablishment[0]!.warnings.join(" ")).not.toMatch(/Coefficients différents/);
    const q = estimate(jours, [v("2026-01-01", "31"), v("2026-11-10", "31.00"), v("2026-11-15", "33")]);
    expect(q.byEstablishment[0]!.warnings.join(" ")).toMatch(
      /Coefficients différents sur la période : 31 % à partir du 01\/01\/2026, 33 % à partir du 15\/11\/2026/,
    );
  });

  it("version sans coefficient (seuil seul) : le coefficient précédent continue de s'appliquer", () => {
    const p = estimate([day("2026-11-02", 60), day("2026-11-20", 60)], [v("2026-01-01", "42"), v("2026-11-15", null)]);
    expect(p.loadedHt.value).toBe("34.08"); // 24 × 1,42
    expect(p.injected).toBe(true);
    expect(p.byEstablishment[0]!.coefficient.value).toBe("42.00");
  });

  it("coefficient absent : chargée « Donnée manquante », rien n'est injecté, brut toujours affiché", () => {
    for (const versions of [[], [v("2026-01-01", null)]]) {
      const p = estimate([day("2026-11-02", 420)], versions);
      expect(p.grossHt.value).toBe("84.00");
      expect(p.loadedHt).toMatchObject({ value: null, status: "missing", reliability: "none" });
      expect(p.byEstablishment[0]!.coefficient).toMatchObject({ value: null, status: "missing" });
      expect(p.expenses).toEqual([]);
      expect(p.injected).toBe(false);
    }
    // Version postérieure au premier jour travaillé : pas de taux pour ce jour → tout l'établissement reste manquant.
    expect(estimate([day("2026-11-02", 60), day("2026-11-20", 60)], [v("2026-11-15", "50")]).loadedHt.value).toBeNull();
  });

  it("aucun arrondi intermédiaire : 3 × 7 min à 11,8833 € = 4,16 € (et non 3 × 1,39)", () => {
    const p = estimate(
      [
        day("2026-11-02", 7, { rate: "11.8833" }),
        day("2026-11-03", 7, { rate: "11.8833" }),
        day("2026-11-04", 7, { rate: "11.8833" }),
      ],
      [v("2026-01-01", "0")],
    );
    expect(p.grossHt.value).toBe("4.16");
    expect(p.loadedHt.value).toBe("4.16");
  });

  it("avenant en cours de mois : le taux suit le jour travaillé", () => {
    const p = estimate(
      [day("2026-11-02", 600, { rate: "12" }), day("2026-11-20", 600, { rate: "13" })],
      [v("2026-01-01", "0")],
    );
    expect(p.grossHt.value).toBe("250.00");
  });

  it("taux manquant, salaire converti, planning, pointages à valider : avertissements et fiabilité", () => {
    const p = estimate(
      [
        day("2026-11-02", 420, { employeeId: "dir", rate: null, rateMethod: null }),
        day("2026-11-03", 420, {
          employeeId: "max",
          method: "planning",
          rate: "11.88",
          rateMethod: "monthly_converted",
        }),
      ],
      [v("2026-01-01", "42")],
      {
        notes: [{ establishmentId: E, draftMinutes: 300, pendingClock: 2 }],
        withDetail: true,
        employeeNames: { max: "Max Fictif", dir: "Dirigeant Fictif" },
      },
    );
    const b = p.byEstablishment[0]!;
    expect(b.missingRate).toEqual([{ employeeId: "dir", minutes: 420 }]);
    expect(b.hours).toEqual({ validated: 420, clock: 0, planning: 420 });
    expect(b.reliability).toBe("low");
    const w = b.warnings.join(" | ");
    expect(w).toMatch(/5 h planifiées dans une semaine non publiée, non comptées/);
    expect(w).toMatch(/2 pointages à valider ignorés/);
    expect(w).toMatch(/7 h sans taux horaire \(1 salarié/);
    expect(w).toMatch(/7 h valorisées au salaire mensuel converti/);
    expect(w).toMatch(
      /Inclus : majorations.*congés payés.*primes saisies, cotisations patronales sur les repas validés.*Non inclus : absences.*intérimaires/,
    );
    expect(p.detail).toEqual(
      expect.arrayContaining([
        {
          establishmentId: E,
          employeeId: "dir",
          name: "Dirigeant Fictif",
          minutes: 420,
          missingMinutes: 420,
          grossHt: null,
          rateMethod: null,
        },
        {
          establishmentId: E,
          employeeId: "max",
          name: "Max Fictif",
          minutes: 420,
          missingMinutes: 0,
          grossHt: "83.16",
          rateMethod: "monthly_converted",
        },
      ]),
    );
    // Sans le droit de voir l'équipe : pas de détail par salarié.
    expect(estimate([day("2026-11-02", 420)], [v("2026-01-01", "42")]).detail).toBeUndefined();
  });

  it("heures majorées signalées (tranches HCR via splitWeek) et valorisées (FIN-011)", () => {
    const week = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"].map((d) => day(d, 8 * 60));
    const p = estimate(week, [v("2026-01-01", "42")]);
    expect(p.byEstablishment[0]!.overtime).toEqual({
      complementary: 0,
      comp10: 0,
      comp25: 0,
      ot10: 4 * 60,
      ot20: 60,
      ot50: 0,
    });
    expect(p.byEstablishment[0]!.warnings.join(" ")).toMatch(
      /4 h à \+10 %, 1 h à \+20 % ; majorations valorisées \(7,20 € brut\)/,
    );
    expect(p.byEstablishment[0]!.reliability).toBe("medium");
    // 40 h × 12 = 480 ; majorations 4 h × 12 × 10 % + 1 h × 12 × 20 % = 7,20.
    expect(p.grossHt.value).toBe("487.20");
  });
});

describe("K-109 : salaire individuel non déductible sans le droit Équipe", () => {
  it("un seul salarié valorisé : montants et heures « Non communiqué », la charge synthétique reste injectée", () => {
    const one = estimate(
      [day("2026-11-02", 420), day("2026-11-03", 420, { method: "planning" })],
      [v("2026-01-01", "42")],
      { confidential: true },
    );
    const b = one.byEstablishment[0]!;
    expect(b.confidential).toBe(true);
    expect(b.grossHt).toMatchObject({ value: null, status: "estimated" });
    expect(b.loadedHt).toMatchObject({ value: null, status: "estimated" });
    expect(b.hours).toEqual({ validated: 0, clock: 0, planning: 0 });
    expect(b.warnings.join(" ")).not.toMatch(/\d+ h/);
    expect(b.warnings[0]).toMatch(/^Non communiqué/);
    expect(one.grossHt.value).toBeNull();
    expect(one.loadedHt).toMatchObject({ value: null, status: "estimated" });
    expect(one.loadedHt.warnings[0]).toMatch(/^Non communiqué/);
    expect(one.hasGross).toBe(true);
    expect(one.injected).toBe(true);
    expect(one.expenses).toHaveLength(1);
    // Avec le droit Équipe, ou à partir de deux salariés : montants visibles.
    expect(estimate([day("2026-11-02", 420)], [v("2026-01-01", "42")]).grossHt.value).toBe("84.00");
    const two = estimate(
      [day("2026-11-02", 420), day("2026-11-02", 420, { employeeId: "max" })],
      [v("2026-01-01", "42")],
      { confidential: true },
    );
    expect(two.byEstablishment[0]!.confidential).toBe(false);
    expect(two.grossHt.value).toBe("168.00");
  });
  it("plusieurs établissements : un seul masqué suffit à masquer le total (sinon retrouvé par différence)", () => {
    const p = estimate(
      [
        day("2026-11-02", 420),
        day("2026-11-02", 420, { employeeId: "max" }),
        day("2026-11-02", 420, { establishmentId: F, employeeId: "bob" }),
      ],
      [v("2026-01-01", "42"), v("2026-01-01", "42", F)],
      { establishmentIds: [E, F], confidential: true },
    );
    expect(p.byEstablishment.find((e) => e.establishmentId === E)!.grossHt.value).toBe("168.00");
    expect(p.byEstablishment.find((e) => e.establishmentId === F)!.confidential).toBe(true);
    expect(p.grossHt.value).toBeNull();
    expect(p.loadedHt.value).toBeNull();
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "1000.00")],
      expenses: [...p.charges, ...p.expenses],
      payroll: p,
    });
    expect(r.payrollMethod.label).toMatch(/injectée/);
    expect(r.operatingResult.warnings.join(" ")).not.toMatch(/coefficient de charges patronales non renseigné/);
  });
});

describe("FIN-PAYROLL-003 : charge saisie / estimation", () => {
  const days = ["2026-11-02", "2026-11-03", "2026-11-16", "2026-11-17"].map((d) => day(d, 60));
  it("sans décision : la charge remplace l'estimation des jours couverts ; segments découpés autour", () => {
    const p = estimate(days, [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-03", "2026-11-16", "500.00")],
    });
    expect(p.overlaps).toHaveLength(1);
    expect(p.overlaps[0]).toMatchObject({
      expenseId: "c1",
      replaced: true,
      excluded: false,
      from: "2026-11-03",
      to: "2026-11-16",
      days: 2,
      amountHt: "500.0000",
    });
    expect(p.overlaps[0]!.reason).toMatch(
      /Masse salariale estimée remplacée par la charge « Paie novembre » \(500,00\s€\sHT sur la période\) du 03\/11 au 16\/11/,
    );
    expect(p.charges.map((c) => c.id)).toEqual(["c1"]);
    expect(p.expenses.map((e) => [e.periodStart, e.periodEnd, e.amountHt])).toEqual([
      ["2026-11-02", "2026-11-02", "12"],
      ["2026-11-17", "2026-11-17", "12"],
    ]);
    expect(p.byEstablishment[0]!.replacedDays).toEqual(["2026-11-03", "2026-11-16"]);
  });
  it("keep : les deux comptent ; exclude : la charge sort ; prévisionnelle : l'estimation prime", () => {
    const keep = estimate(days, [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-01", "2026-11-30", "100.00", "keep")],
    });
    expect(keep.overlaps[0]).toMatchObject({ replaced: false, excluded: false });
    expect(keep.charges).toHaveLength(1);
    expect(keep.loadedHt.value).toBe("48.00");
    const ex = estimate(days, [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-01", "2026-11-30", "100.00", "exclude")],
    });
    expect(ex.overlaps[0]).toMatchObject({ replaced: false, excluded: true });
    expect(ex.charges).toEqual([]);
    expect(ex.loadedHt.value).toBe("48.00");
    // Prévision limitée aux semaines estimées (2–8 et 16–22/11) : elle prime sur l'estimation partout.
    const fc = estimate(days, [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-02", "2026-11-22", "100.00", null, "forecast")],
    });
    expect(fc.overlaps[0]).toMatchObject({ replaced: false, estimateInjected: true });
    expect(fc.overlaps[0]!.reason).toMatch(/Charge prévisionnelle/);
    // 9–15/11 n'a aucune heure estimée : 7/21 de la prévision restent comptés.
    expect(fc.overlaps[0]).toMatchObject({ partial: true, excluded: true });
    expect(fc.charges.map((c) => [c.periodStart, c.periodEnd])).toEqual([["2026-11-09", "2026-11-15"]]);
    const full = estimate(days.slice(0, 2), [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-02", "2026-11-08", "100.00", null, "forecast")],
    });
    expect(full.overlaps[0]).toMatchObject({ excluded: true, partial: false, keptHt: "0.0000" });
    expect(full.charges).toEqual([]);
  });

  it("prévision mensuelle, planning publié la première semaine seulement : comptée au prorata des autres jours", () => {
    const p = estimate(
      [day("2026-11-02", 420, { method: "planning" }), day("2026-11-03", 420, { method: "planning" })],
      [v("2026-01-01", "42")],
      { payrollCharges: [charge("prev", "2026-11-01", "2026-11-30", "5000.00", null, "forecast")] },
    );
    const o = p.overlaps[0]!;
    expect(o).toMatchObject({
      partial: true,
      excluded: true,
      estimateInjected: true,
      from: "2026-11-02",
      to: "2026-11-03",
    });
    // 1/11 (semaine précédente) et 9–30/11 : 23 jours sur 30 → 3 833,33 € HT.
    expect(o.keptHt).toBe("3833.3333");
    expect(o.reason).toMatch(/3\s833,33\s€\sHT restent comptés/);
    expect(p.charges.map((c) => [c.periodStart, c.periodEnd])).toEqual([
      ["2026-11-01", "2026-11-01"],
      ["2026-11-09", "2026-11-30"],
    ]);
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "10000.00")],
      expenses: [...p.charges, ...p.expenses],
      payroll: p,
    });
    // 3 833,3333 + 168 × 1,42 = 4 071,8933 ; ÷ 10 000
    expect(r.laborCostRatio.value).toBe("40.72");
  });

  it("sans coefficient (rien d'injecté) : une prévision ou une charge « exclure » reste comptée", () => {
    for (const c of [
      charge("prev", "2026-11-01", "2026-11-30", "5000.00", null, "forecast"),
      charge("ex", "2026-11-01", "2026-11-30", "5000.00", "exclude"),
    ]) {
      const p = estimate([day("2026-11-02", 420, { method: "planning" })], [], { payrollCharges: [c] });
      expect(p.injected).toBe(false);
      expect(p.expenses).toEqual([]);
      expect(p.charges.map((x) => [x.id, x.amountHt])).toEqual([[c.id, "5000.00"]]);
      expect(p.overlaps[0]).toMatchObject({
        excluded: false,
        replaced: false,
        estimateInjected: false,
        keptHt: "5000.0000",
      });
      expect(p.overlaps[0]!.reason).toMatch(/aucune masse salariale chargée estimée n'est injectée/);
      const r = computeOperatingResult({
        period,
        now,
        isDemo: false,
        lastSyncAt: null,
        sales: [sale("2026-11-02", "10000.00")],
        expenses: [...p.charges, ...p.expenses],
        payroll: p,
      });
      expect(r.laborCostRatio.value).toBe("50.00");
      expect(r.missingCategories).not.toContain("payroll");
    }
  });
  it("charge récurrente à cheval sur la fenêtre : part proratisée, une seule ligne par charge", () => {
    const occ = [
      charge("r1", "2026-10-15", "2026-11-14", "3100.00"),
      charge("r1", "2026-11-15", "2026-12-14", "3000.00"),
    ];
    const r = detectPayrollOverlap(occ, days, period, () => true);
    expect(r.overlaps).toHaveLength(1);
    // 3 100 × 14/31 + 3 000 × 16/30 = 1 400 + 1 600
    expect(r.overlaps[0]).toMatchObject({ amountHt: "3000.0000", days: 4, from: "2026-11-02", to: "2026-11-17" });
    expect(r.kept).toHaveLength(2);
  });
  it("aucun jour estimé couvert, autre établissement, facture d'intérim : jamais un doublon", () => {
    const r = detectPayrollOverlap(
      [
        charge("c-dec", "2026-12-01", "2026-12-31", "100.00"),
        { ...charge("c-b", "2026-11-01", "2026-11-30", "100.00"), establishmentId: F },
        { ...charge("inv1", "2026-11-03", "2026-11-03", "250.00"), source: "purchase" },
      ],
      days,
      period,
      () => true,
    );
    expect(r.overlaps).toEqual([]);
    expect(r.kept.map((k) => k.id)).toEqual(["c-dec", "c-b", "inv1"]);
  });
});

describe("Labor cost et résultat avec la masse salariale estimée", () => {
  const sales = [sale("2026-11-02", "1000.00"), sale("2026-11-03", "1000.00")];
  const run = (p: ReturnType<typeof estimate>, extra: Parameters<typeof computeOperatingResult>[0]["expenses"] = []) =>
    computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales,
      expenses: [...p.charges, ...p.expenses, ...extra],
      payroll: p,
    });

  it("estimation seule : labor cost, catégorie payroll présente, sources et formule nomment la méthode", () => {
    const p = estimate(
      [day("2026-11-02", 600, { method: "planning" }), day("2026-11-03", 600)],
      [v("2026-01-01", "50")],
    );
    const r = run(p);
    // 240 × 1,5 = 360 ; 360 ÷ 2 000 = 18 %. Fiabilité : base faible (4 catégories essentielles manquantes).
    expect(r.payrollGross.value).toBe("240.00");
    expect(r.payrollLoaded).toMatchObject({
      value: "360.00",
      status: "estimated",
      label: "Masse salariale chargée estimée",
    });
    expect(r.laborCostRatio).toMatchObject({ value: "18.00", status: "estimated", reliability: "low" });
    expect(r.laborCostRatio.formula).toMatch(
      /charges « salaires et cotisations » retenues \+ masse salariale chargée estimée.*planning publié.*à valider par l'expert-comptable/,
    );
    expect(r.laborCostRatio.evidence).toContain(`masse-salariale:${E}:2026-11-02:2026-11-03`);
    expect(r.missingCategories).not.toContain("payroll");
    expect(r.chargesHt.sources.join(" ")).toMatch(/Planning publié, pointages et contrats/);
    expect(r.operatingResult.reliability).not.toBe("high");
    // FIN-007 : sans aucun achat food ni beverage, le prime cost est une donnée manquante (jamais la seule masse salariale).
    expect(r.primeCostRatio).toMatchObject({ value: null, status: "missing" });
    expect(r.primeCostRatio.warnings.join(" ")).toMatch(/coût nourriture, coût boissons/);
    expect(r.payrollLoaded.warnings).toContain(
      "Estimation de gestion : ne remplace ni les bulletins de paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.",
    );
  });

  it("fiabilité plafonnée par l'estimation : résultat complet (élevée) → moyenne avec du planning", () => {
    const full = eachDay(period).map((d) => sale(d, "100.00"));
    const others = (["food", "beverage", "rent", "energy"] as const).map((c) => ({
      id: c,
      category: c,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "100.00",
      status: "real_unvalidated" as const,
    }));
    const base = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: full,
      expenses: [
        ...others,
        {
          id: "pay",
          category: "payroll",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          amountHt: "100.00",
          status: "real_unvalidated",
        },
      ],
    });
    expect(base.operatingResult.reliability).toBe("high");
    const p = estimate([day("2026-11-02", 600, { method: "planning" })], [v("2026-01-01", "50")]);
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: full,
      expenses: [...others, ...p.expenses],
      payroll: p,
    });
    expect(r.laborCostRatio).toMatchObject({ value: "6.00", reliability: "medium" }); // 180 ÷ 3 000
    expect(r.operatingResult.reliability).toBe("medium");
    expect(r.primeCostRatio.reliability).toBe("medium");
  });

  it("charge seule, puis charge + estimation (keep)", () => {
    const only = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales,
      expenses: [
        {
          id: "c1",
          category: "payroll",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          amountHt: "300.00",
          status: "real_unvalidated",
        },
      ],
    });
    expect(only.laborCostRatio.value).toBe("15.00");
    expect(only.payrollLoaded).toMatchObject({ value: null, status: "missing" });
    const p = estimate([day("2026-11-02", 600)], [v("2026-01-01", "0")], {
      payrollCharges: [charge("c1", "2026-11-01", "2026-11-30", "300.00", "keep")],
    });
    const both = run(p);
    expect(both.laborCostRatio.value).toBe("21.00"); // (300 + 120) ÷ 2 000
    expect(both.payrollOverlaps[0]).toMatchObject({ expenseId: "c1", replaced: false, excluded: false });
  });

  it("coefficient absent : payroll reste manquante, avertissement explicite, rien d'injecté", () => {
    const p = estimate([day("2026-11-02", 600)], []);
    const r = run(p);
    expect(r.missingCategories).toContain("payroll");
    expect(r.laborCostRatio).toMatchObject({ value: null, status: "missing" });
    expect(r.laborCostRatio.warnings.join(" ")).toMatch(/coefficient de charges patronales non renseigné/);
    expect(r.operatingResult.warnings.join(" ")).toMatch(/Masse salariale chargée : Donnée manquante/);
    expect(r.payrollGross.value).toBe("120.00");
  });

  it("fiabilité plafonnée : taux manquant → faible ; facture d'intérim signalée", () => {
    const p = estimate(
      [day("2026-11-02", 600), day("2026-11-03", 600, { employeeId: "x", rate: null, rateMethod: null })],
      [v("2026-01-01", "0")],
    );
    const r = run(p, [
      {
        id: "inv",
        source: "purchase",
        category: "payroll",
        periodStart: "2026-11-05",
        periodEnd: "2026-11-05",
        amountHt: "200.00",
        status: "real_unvalidated",
      },
    ]);
    expect(r.laborCostRatio.reliability).toBe("low");
    expect(r.operatingResult.reliability).toBe("low");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/intérim/);
    expect(r.laborCostRatio.value).toBe("16.00"); // (120 + 200) ÷ 2 000
  });
});

describe("FIN-011 : majorations, primes et congés payés dans la masse salariale", () => {
  it("premiumMinutePct : heures au-delà de 35 h au barème HCR, complémentaires à 10 % puis 25 %", () => {
    expect(premiumMinutePct(35 * 60, 35 * 60).toString()).toBe("0");
    // 35 h de contrat, 44 h travaillées : 4 h à 10 %, 4 h à 20 %, 1 h à 50 %.
    expect(premiumMinutePct(44 * 60, 35 * 60).toString()).toBe(String(240 * 10 + 240 * 20 + 60 * 50));
    // 39 h de contrat : le taux est un taux de base (mensuel ÷ 170,73 h), 41 h → 4 h à 10 % et 2 h à 20 %.
    expect(premiumMinutePct(41 * 60, 39 * 60).toString()).toBe(String(240 * 10 + 120 * 20));
    // Temps partiel 24 h : 28 h travaillées → 2 h 24 (dixième) à 10 %, 1 h 36 à 25 %.
    expect(premiumMinutePct(28 * 60, 24 * 60).toString()).toBe(String(144 * 10 + 96 * 25));
    // Extra (sans contrat hebdomadaire) : majoré au-delà de 35 h.
    expect(premiumMinutePct(37 * 60, null).toString()).toBe(String(120 * 10));
  });

  it("provision de congés payés de 10 % sur le brut et la chargée, jour par jour ; primes ajoutées à leur date", () => {
    const days = [day("2026-11-02", 600), day("2026-11-03", 600)];
    const base = estimate(days, [v("2026-01-01", "40")]);
    expect(base.grossHt.value).toBe("240.00");
    const p = computePayrollEstimate({
      period,
      establishmentIds: [E],
      days,
      versions: [v("2026-01-01", "40")],
      payrollCharges: [],
      notes: [],
      withDetail: false,
      isDemo: false,
      now,
      bonuses: [
        { establishmentId: E, employeeId: "eva", date: "2026-11-03", amountGross: "100.00" },
        { establishmentId: F, employeeId: "x", date: "2026-11-03", amountGross: "999.00" },
      ],
    });
    // (240 + 100) × 1,10 = 374 ; chargée × 1,40 = 523,60.
    expect(p.grossHt.value).toBe("374.00");
    expect(p.loadedHt.value).toBe("523.60");
    const w = p.byEstablishment[0]!.warnings.join(" ");
    expect(w).toMatch(/Primes saisies comprises : 100,00 € brut/);
    expect(w).toMatch(/Provision de congés payés comprise : 34,00 € brut/);
    expect(
      Money.sum(p.expenses.map((e) => Money.of(e.amountHt)))
        .round()
        .toFixed(),
    ).toBe("523.60");
  });

  it("semaine coupée par la fin du mois : majorée une fois, dans le mois de son dernier jour (novembre + décembre = la plage)", () => {
    // Semaine du lundi 30 novembre : 10 h le 30, puis 10 h les 1er, 2 et 3 décembre = 40 h.
    const all = [day("2026-11-30", 600), day("2026-12-01", 600), day("2026-12-02", 600), day("2026-12-03", 600)];
    const nov = { from: "2026-11-01", to: "2026-11-30" },
      dec = { from: "2026-12-01", to: "2026-12-31" };
    const run = (p: typeof nov) =>
      estimate(
        all.filter((d) => d.date >= p.from && d.date <= p.to),
        [v("2026-01-01", "40")],
        { period: p, contextDays: all.filter((d) => d.date < p.from || d.date > p.to) },
      );
    const n = run(nov),
      d = run(dec),
      both = run({ from: "2026-11-01", to: "2026-12-31" });
    // Novembre : 10 h × 12 = 120, la semaine finit en décembre. Décembre : 30 h × 12 = 360 + majorations de la semaine
    // entière (4 h à +10 % et 1 h à +20 % = 7,20).
    expect(n.grossHt.value).toBe("120.00");
    expect(d.grossHt.value).toBe("367.20");
    expect(both.grossHt.value).toBe("487.20");
    expect(d.byEstablishment[0]!.overtime).toMatchObject({ ot10: 240, ot20: 60 });
    expect(n.byEstablishment[0]!.overtime).toMatchObject({ ot10: 0, ot20: 0 });
    // Sans les jours hors période, décembre ne voyait que 30 h : aucune majoration (l'erreur corrigée).
    expect(estimate(all.slice(1), [v("2026-01-01", "40")], { period: dec }).grossHt.value).toBe("360.00");
  });

  it("C19-021 : la semaine d'un salarié sur deux établissements de la même société se compte en entier", () => {
    // 2 × 8 h dans chaque établissement et un jour de congé payé (7 h) = 39 h : 4 h à +10 %, faites en dernier dans F.
    const here = [day("2026-11-02", 480), day("2026-11-03", 480)];
    const there = [day("2026-11-04", 480, { establishmentId: F }), day("2026-11-05", 480, { establishmentId: F })];
    const rates = [v("2026-01-01", "40"), v("2026-01-01", "40", F)];
    const leaveDays = [{ employeeId: "eva", date: "2026-11-06", part: "journee" }];
    const same = { [E]: "soc", [F]: "soc" };
    const group = estimate([...here, ...there], rates, { establishmentIds: [E, F], leaveDays, companyOf: same });
    const of = (id: string) => group.byEstablishment.find((x) => x.establishmentId === id)!;
    expect(of(F).overtime).toMatchObject({ ot10: 240 });
    expect(of(E).overtime).toMatchObject({ ot10: 0 });
    expect(group.grossHt.value).toBe("388.80"); // 32 h × 12 + 4 h × 1,20
    // Seul, chaque établissement donne la même chose que dans le groupe.
    const alone = (id: string, own: PayrollDayInput[], other: PayrollDayInput[]) =>
      estimate(own, rates, { establishmentIds: [id], leaveDays, companyOf: same, siblingDays: other }).grossHt.value;
    expect([alone(E, here, there), alone(F, there, here)]).toEqual(["192.00", "196.80"]);
    // Deux sociétés : deux employeurs, deux semaines séparées. Planning ailleurs, jamais pointé : ne compte pas.
    const other = { [E]: "soc", [F]: "autre" };
    expect(
      estimate(there, rates, { establishmentIds: [F], leaveDays, companyOf: other, siblingDays: here }).grossHt.value,
    ).toBe("192.00");
    const planned = here.map((d) => ({ ...d, method: "planning" as const }));
    expect(
      estimate(there, rates, { establishmentIds: [F], leaveDays, companyOf: same, siblingDays: planned }).grossHt.value,
    ).toBe("192.00");
  });

  it("repas validés : seules les cotisations patronales sur l'avantage s'ajoutent (la nourriture est dans le coût des marchandises)", () => {
    const p = estimate([day("2026-11-02", 600)], [v("2026-01-01", "40")], {
      bonuses: [{ establishmentId: E, employeeId: "eva", date: "2026-11-02", amountGross: "9.00", kind: "repas" }],
    });
    expect(p.grossHt.value).toBe("120.00");
    expect(p.loadedHt.value).toBe("171.60"); // 120 × 1,40 + 9 × 40 %
    expect(
      Money.sum(p.expenses.map((e) => Money.of(e.amountHt)))
        .round()
        .toFixed(),
    ).toBe("171.60");
  });

  it("une prime d'un jour remplacé par une charge « salaires » saisie n'est pas comptée deux fois", () => {
    const p = estimate([day("2026-11-02", 600), day("2026-11-03", 600)], [v("2026-01-01", "40")], {
      payrollCharges: [charge("c1", "2026-11-03", "2026-11-03", "50.00")],
      bonuses: [{ establishmentId: E, employeeId: "eva", date: "2026-11-03", amountGross: "100.00" }],
    });
    expect(p.grossHt.value).toBe("120.00");
  });
});
