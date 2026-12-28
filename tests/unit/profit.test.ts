import { describe, expect, it } from "vitest";
import {
  DEFAULT_CORPORATE_TAX,
  Money,
  comparisonPeriod,
  computeHourlyProfit,
  computeOperatingResult,
  corporateTaxOnAnnual,
  effectiveTaxRate,
  fiscalYearToDate,
  isoWeek,
  missingTaxRate,
  notSubjectTaxRate,
  profitBuckets,
  profitLineFromResult,
  staffMinutesByHour,
  sumProfitLines,
  type ExpenseInput,
  type SaleInput,
} from "@/lib/finance";

const sale = (d: string, ht: string): SaleInput => ({
  id: `s-${d}-${ht}`,
  businessDate: d,
  amountHt: ht,
  amountTtc: ht,
  covers: null,
  status: "real_unvalidated",
  batchId: "b1",
});
const exp = (category: ExpenseInput["category"], from: string, to: string, ht: string): ExpenseInput => ({
  id: `${category}-${from}`,
  category,
  periodStart: from,
  periodEnd: to,
  amountHt: ht,
  status: "real_unvalidated",
});

describe("Impôt sur les sociétés estimé (FIN-PROFIT-002)", () => {
  it("15 % jusqu'à 42 500 € puis 25 %", () => {
    expect(corporateTaxOnAnnual(Money.of("40000"), DEFAULT_CORPORATE_TAX).toFixed()).toBe("6000.00");
    // 42 500 × 15 % + 57 500 × 25 % = 6 375 + 14 375
    expect(corporateTaxOnAnnual(Money.of("100000"), DEFAULT_CORPORATE_TAX).toFixed()).toBe("20750.00");
    expect(corporateTaxOnAnnual(Money.of("-5000"), DEFAULT_CORPORATE_TAX).toFixed()).toBe("0.00");
    expect(
      corporateTaxOnAnnual(Money.of("100000"), { ...DEFAULT_CORPORATE_TAX, reducedRateEligible: false }).toFixed(),
    ).toBe("25000.00");
  });

  it("taux effectif sur le bénéfice annualisé ; bénéfice négatif : 0 %", () => {
    // 10 000 € sur 73 jours → 50 000 € par an → 6 375 + 1 875 = 8 250 → 16,5 %
    const r = effectiveTaxRate(Money.of("10000"), 73, DEFAULT_CORPORATE_TAX);
    expect(r.annualisedProfit).toBe("50000.00");
    expect(r.annualTax).toBe("8250.00");
    expect(r.ratePct).toBe("16.5");
    expect(effectiveTaxRate(Money.of("-200"), 30, DEFAULT_CORPORATE_TAX).ratePct).toBe("0");
  });

  it("FIN-010 : le taux se fonde sur l'exercice en cours, quelle que soit la fenêtre affichée", () => {
    expect(fiscalYearToDate("2026-11-28", null)).toEqual({ from: "2026-01-01", to: "2026-11-28" });
    expect(fiscalYearToDate("2026-11-28", 12)).toEqual({ from: "2026-01-01", to: "2026-11-28" });
    expect(fiscalYearToDate("2026-11-28", 6)).toEqual({ from: "2026-07-01", to: "2026-11-28" });
    expect(fiscalYearToDate("2026-03-10", 6)).toEqual({ from: "2025-07-01", to: "2026-03-10" });
    expect(fiscalYearToDate("2026-07-01", 6)).toEqual({ from: "2026-07-01", to: "2026-07-01" });
    expect(fiscalYearToDate("2026-01-31", 1)).toEqual({ from: "2025-02-01", to: "2026-01-31" });
  });
});

describe("Tranches et comparaisons (FIN-PROFIT-004)", () => {
  it("semaines ISO rognées à la période et mois calendaires", () => {
    const w = profitBuckets({ from: "2026-12-01", to: "2026-12-14" }, "week");
    expect(w.map((b) => b.period)).toEqual([
      { from: "2026-12-01", to: "2026-12-06" },
      { from: "2026-12-07", to: "2026-12-13" },
      { from: "2026-12-14", to: "2026-12-14" },
    ]);
    expect(w[0]!.label).toMatch(/^Semaine 49 .*partielle$/);
    const m = profitBuckets({ from: "2026-01-15", to: "2026-03-31" }, "month");
    expect(m.map((b) => b.label)).toEqual(["janv. 2026 (du 15 au 31)", "févr. 2026", "mars 2026"]);
    const one = (from: string, to: string) => profitBuckets({ from, to }, "month")[0]!.label;
    expect(one("2026-12-01", "2026-12-24")).toBe("déc. 2026 (du 1er au 24)");
    expect(one("2026-12-01", "2026-12-01")).toBe("déc. 2026 (le 1er)");
    expect(profitBuckets({ from: "2026-12-01", to: "2026-12-03" }, "day").map((b) => b.label)).toEqual([
      "mar. 1er déc.",
      "mer. 2 déc.",
      "jeu. 3 déc.",
    ]);
    expect(isoWeek("2027-01-01")).toEqual({ year: 2026, week: 53 });
  });

  it("même jour de semaine (J − 364), même date, période précédente", () => {
    const d = { from: "2026-12-01", to: "2026-12-01" }; // mardi
    expect(comparisonPeriod(d, "same_weekday")).toEqual({ from: "2025-12-02", to: "2025-12-02" }); // mardi aussi
    expect(comparisonPeriod(d, "same_date")).toEqual({ from: "2025-12-01", to: "2025-12-01" });
    expect(comparisonPeriod(d, "previous")).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(comparisonPeriod({ from: "2026-12-19", to: "2026-12-20" }, "previous")).toEqual({
      from: "2026-12-12",
      to: "2026-12-13",
    });
    expect(comparisonPeriod({ from: "2026-03-01", to: "2026-03-31" }, "previous")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(comparisonPeriod({ from: "2028-02-29", to: "2028-02-29" }, "same_date")).toEqual({
      from: "2027-02-28",
      to: "2027-02-28",
    });
    // Mois entiers : une fin de mois reste une fin de mois, année bissextile comprise (C19-087).
    expect(comparisonPeriod({ from: "2029-02-01", to: "2029-02-28" }, "same_date")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(comparisonPeriod({ from: "2029-01-01", to: "2029-12-31" }, "same_date")).toEqual({
      from: "2028-01-01",
      to: "2028-12-31",
    });
    expect(comparisonPeriod(d, "none")).toBeNull();
  });
});

describe("Bénéfice d'une tranche (FIN-PROFIT-001)", () => {
  const period = { from: "2026-12-01", to: "2026-12-02" };
  const r = computeOperatingResult({
    period,
    now: "2026-12-03T00:00:00Z",
    isDemo: false,
    lastSyncAt: null,
    sales: [sale("2026-12-01", "1000.00"), sale("2026-12-02", "500.00")],
    expenses: [
      exp("food", "2026-12-01", "2026-12-02", "300.00"),
      exp("payroll", "2026-12-01", "2026-12-02", "400.00"),
      exp("rent", "2026-12-01", "2026-12-31", "3100.00"),
    ],
  });
  const rate = effectiveTaxRate(Money.of(r.operatingResult.value!), 2, DEFAULT_CORPORATE_TAX);

  it("avant impôt = CA − marchandises − masse salariale − autres charges ; après impôt = avant − impôt", () => {
    const l = profitLineFromResult(r, rate);
    // loyer : 3 100 × 2/31 = 200
    expect([
      l.revenueHt.value,
      l.costOfGoods.value,
      l.payroll.value,
      l.otherCharges.value,
      l.profitBeforeTax.value,
    ]).toEqual(["1500.00", "300.00", "400.00", "200.00", "600.00"]);
    // 600 € sur 2 jours → 109 500 € par an → IS 6 375 + 16 750 = 23 125 → taux 21,118… %
    expect(l.tax.value).toBe("126.71");
    expect(l.profitAfterTax.value).toBe("473.29");
    expect(l.netMargin.value).toBe("31.55");
    expect(l.profitAfterTax.status).toBe("estimated");
    expect(l.tax.warnings.join(" ")).toMatch(/par défaut/);
  });

  it("aucune vente : Donnée manquante, jamais 0", () => {
    const empty = computeOperatingResult({
      period,
      now: "2026-12-03T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [],
      expenses: [],
    });
    const l = profitLineFromResult(empty, effectiveTaxRate(Money.zero(), 2, DEFAULT_CORPORATE_TAX));
    expect(l.profitBeforeTax.value).toBeNull();
    expect(l.profitAfterTax.value).toBeNull();
    expect(l.payroll).toMatchObject({ value: null, status: "missing" });
  });

  it("FIN-019 : un jour sans vente porte sa part de loyer, et l'écran le dit", () => {
    const sunday = { from: "2026-11-08", to: "2026-11-08" };
    const r = computeOperatingResult({
      period: sunday,
      now: "2026-12-03T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [],
      expenses: [exp("rent", "2026-11-01", "2026-11-30", "3000.00")],
    });
    const l = profitLineFromResult(r, effectiveTaxRate(Money.zero(), 1, DEFAULT_CORPORATE_TAX));
    expect(l.otherCharges.value).toBe("100.00");
    expect(l.otherCharges.formula).toMatch(/jour calendaire \(jours de fermeture compris\)/);
    expect(l.otherCharges.warnings.join(" ")).toMatch(/Jour sans vente/);
  });

  it("FIN-009 : société non soumise à l'IS → impôt 0, après impôt = avant, motif affiché", () => {
    const l = profitLineFromResult(
      r,
      notSubjectTaxRate(DEFAULT_CORPORATE_TAX, { from: "2026-01-01", to: "2026-12-02" }),
    );
    expect([l.tax.value, l.profitAfterTax.value]).toEqual(["0.00", "600.00"]);
    expect(l.tax.warnings.join(" ")).toMatch(/non soumise à l'impôt sur les sociétés/);
    expect(l.tax.warnings.join(" ")).not.toMatch(/par défaut/);
  });

  it("FIN-010 : taux manquant → impôt et après impôt « Donnée manquante », jamais 0", () => {
    const l = profitLineFromResult(r, missingTaxRate(DEFAULT_CORPORATE_TAX, { from: "2026-01-01", to: "2026-12-02" }));
    expect(l.profitBeforeTax.value).toBe("600.00");
    expect(l.tax).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(l.profitAfterTax).toMatchObject({ value: null, status: "missing" });
    expect(l.tax.warnings.join(" ")).toMatch(/Taux d'impôt : Donnée manquante/);
    expect(l.tax.formula).toMatch(/ramené à 365 jours, pas encore connu : 15 % jusqu'à 42\s500\s€ puis 25 %/);
  });

  it("FIN-010 : exercice partiel → seuls les jours couverts sont annualisés, fiabilité basse, avertissement", () => {
    const basis = { from: "2026-01-01", to: "2026-12-02" },
      covered = { from: "2026-12-01", to: "2026-12-02" };
    const t = effectiveTaxRate(Money.of("600.00"), 2, DEFAULT_CORPORATE_TAX, basis, covered);
    expect(t).toMatchObject({ partial: true, annualisedProfit: "109500.00", covered });
    const l = profitLineFromResult(r, t);
    expect(l.tax.value).toBe("126.71");
    expect(l.tax.reliability).toBe("low");
    expect(l.tax.formula).toMatch(/365 jours, soit 109\s500,00\s€ :/);
    expect(l.tax.warnings.join(" ")).toMatch(/Exercice partiel : ALTAIR n'a des ventes que depuis le 01\/12\/2026/);
    expect(effectiveTaxRate(Money.of("600.00"), 336, DEFAULT_CORPORATE_TAX, basis, basis).partial).toBe(false);
  });

  it("somme de deux sociétés", () => {
    const l = profitLineFromResult(r, rate);
    const s = sumProfitLines([l, l]);
    expect(s.profitAfterTax.value).toBe("946.58");
    expect(s.netMargin.value).toBe("31.55");
  });
});

describe("Détail à l'heure (FIN-PROFIT-003)", () => {
  it("présence par heure, service après minuit", () => {
    const m = staffMinutesByHour([
      { start: "11:30", end: "14:00" },
      { start: "22:00", end: "01:00" },
    ]);
    expect(m[11]).toBe(30);
    expect(m[12]).toBe(60);
    expect(m[13]).toBe(60);
    expect(m[23]).toBe(60);
    expect(m[0]).toBe(60);
    expect(m[1]).toBe(0);
  });

  it("répartition au centime : la somme des heures égale le jour quand toutes les ventes sont horodatées", () => {
    const period = { from: "2026-12-01", to: "2026-12-01" };
    const r = computeOperatingResult({
      period,
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-12-01", "700.00"), sale("2026-12-01", "300.00")],
      expenses: [
        exp("food", "2026-12-01", "2026-12-01", "250.00"),
        exp("payroll", "2026-12-01", "2026-12-01", "300.00"),
        exp("rent", "2026-12-01", "2026-12-01", "100.00"),
      ],
    });
    const day = profitLineFromResult(r, effectiveTaxRate(Money.of("350"), 1, DEFAULT_CORPORATE_TAX));
    const sales = Array<string | null>(24).fill(null);
    sales[12] = "700.00";
    sales[20] = "300.00";
    const staff = staffMinutesByHour([
      { start: "12:00", end: "13:00" },
      { start: "19:00", end: "21:00" },
    ]);
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day,
      salesHtByHour: sales,
      untimedHt: "0",
      staffMinutes: staff,
      taxRatePct: "25",
    });
    expect(h.available).toBe(true);
    expect(h.rows.map((x) => x.hour)).toEqual([12, 19, 20]);
    const sum = (k: "revenueHt" | "costOfGoods" | "payroll" | "otherCharges" | "profitBeforeTax") =>
      Money.sum(h.rows.map((x) => Money.of(x.line[k].value ?? "0"))).toFixed();
    expect(sum("revenueHt")).toBe("1000.00");
    expect(sum("costOfGoods")).toBe("250.00");
    expect(sum("payroll")).toBe("300.00");
    expect(sum("otherCharges")).toBe("100.00");
    expect(sum("profitBeforeTax")).toBe("350.00");
    const h12 = h.rows.find((x) => x.hour === 12)!.line;
    // 700 − 175 (25 % du CA) − 100 (1 h sur 3 h de présence) − 33,34
    expect(h12.profitBeforeTax.value).toBe("391.66");
    expect(h12.tax.value).toBe("97.92");
  });

  it("coûts inconnus : jamais 0 € dans une heure, ni un bénéfice égal aux ventes (C19-361)", () => {
    const heures = (expenses: ExpenseInput[]) => {
      const r = computeOperatingResult({
        period: { from: "2026-12-01", to: "2026-12-01" },
        now: "2026-12-02T00:00:00Z",
        isDemo: false,
        lastSyncAt: null,
        sales: [sale("2026-12-01", "1000.00")],
        expenses,
      });
      const h = computeHourlyProfit({
        date: "2026-12-01",
        day: profitLineFromResult(r, missingTaxRate(DEFAULT_CORPORATE_TAX)),
        salesHtByHour: Array.from({ length: 24 }, (_, i) => (i === 12 ? "600.00" : null)),
        untimedHt: "400.00",
        staffMinutes: Array(24).fill(0),
        taxRatePct: "25",
      });
      return {
        lignes: [h.rows[0]!.line, h.untimedRow!].map((l) =>
          [l.revenueHt, l.costOfGoods, l.payroll, l.otherCharges, l.profitBeforeTax, l.tax].map((f) => f.value),
        ),
        alertes: h.warnings.join(" "),
      };
    };
    const vide = heures([]);
    expect(vide.lignes).toEqual([
      ["600.00", null, null, null, null, null],
      ["400.00", null, null, null, null, null],
    ]);
    expect(vide.alertes).toContain("le bénéfice ne peut pas être estimé");
    expect(vide.alertes).not.toContain("surestimé");
    const loyer = heures([exp("rent", "2026-12-01", "2026-12-01", "100.00")]);
    expect(loyer.lignes[0]).toEqual(["600.00", null, null, "60.00", "540.00", "135.00"]);
    expect(loyer.alertes).toContain("Masse salariale du jour : Donnée manquante, non déduite dans les heures");
  });

  it.each([
    ["une heure où les remboursements dépassent les ventes", ["700.00", "-40.00", "340.00"], "250.00"],
    ["une journée entière de remboursements", ["-30.00", "-10.00", "-60.00"], "20.01"],
  ])("%s : la page s'affiche et la somme reste juste (C19-385)", (_, heures, achats) => {
    const total = Money.sum(heures.map((x) => Money.of(x))).toFixed();
    const r = computeOperatingResult({
      period: { from: "2026-12-01", to: "2026-12-01" },
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: heures.map((x) => sale("2026-12-01", x)),
      expenses: [exp("food", "2026-12-01", "2026-12-01", achats)],
    });
    const salesHtByHour = Array<string | null>(24).fill(null);
    heures.forEach((x, i) => (salesHtByHour[12 + i] = x));
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day: profitLineFromResult(r, effectiveTaxRate(Money.of("0"), 1, DEFAULT_CORPORATE_TAX)),
      salesHtByHour,
      untimedHt: "0",
      staffMinutes: Array<number>(24).fill(0),
      taxRatePct: null,
    });
    const somme = (k: "revenueHt" | "costOfGoods") =>
      Money.sum(h.rows.map((x) => Money.of(x.line[k].value ?? "0"))).toFixed();
    expect(h.rows).toHaveLength(3);
    expect(somme("revenueHt")).toBe(total);
    expect(somme("costOfGoods")).toBe(achats);
  });

  it("une heure de remboursements à perte n'a pas de marge nette (C19-404)", () => {
    const r = computeOperatingResult({
      period: { from: "2026-12-01", to: "2026-12-01" },
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-12-01", "700.00"), sale("2026-12-01", "-40.00")],
      expenses: [
        exp("food", "2026-12-01", "2026-12-01", "100.00"),
        exp("payroll", "2026-12-01", "2026-12-01", "200.00"),
        exp("rent", "2026-12-01", "2026-12-01", "60.00"),
      ],
    });
    const salesHtByHour = Array<string | null>(24).fill(null);
    salesHtByHour[12] = "700.00";
    salesHtByHour[15] = "-40.00";
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day: profitLineFromResult(r, effectiveTaxRate(Money.of("300"), 1, DEFAULT_CORPORATE_TAX)),
      salesHtByHour,
      untimedHt: "0",
      staffMinutes: staffMinutesByHour([{ start: "12:00", end: "13:00" }]),
      taxRatePct: "15",
    });
    const perte = h.rows.find((x) => x.hour === 15)!.line;
    expect(Money.of(perte.profitAfterTax.value!).isNegative()).toBe(true);
    expect(perte.netMargin).toMatchObject({ value: null, status: "missing" });
    expect(h.rows.find((x) => x.hour === 12)!.line.netMargin.value).not.toBeNull();
  });

  it("sans heure de vente ni présence : indisponible (Donnée manquante)", () => {
    const period = { from: "2026-12-01", to: "2026-12-01" };
    const r = computeOperatingResult({
      period,
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-12-01", "100.00")],
      expenses: [],
    });
    const day = profitLineFromResult(r, effectiveTaxRate(Money.of("100"), 1, DEFAULT_CORPORATE_TAX));
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day,
      salesHtByHour: Array(24).fill(null),
      untimedHt: "100.00",
      staffMinutes: Array(24).fill(0),
      taxRatePct: "15",
    });
    expect(h.available).toBe(false);
    expect(h.warnings[0]).toMatch(/Donnée manquante/);
  });
});

describe("Ventes sans heure (FIN-PROFIT-003)", () => {
  it("aucune vente horodatée : 100 % du CA est dit sans heure (C19-149)", () => {
    const r = computeOperatingResult({
      period: { from: "2026-12-01", to: "2026-12-01" },
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-12-01", "1000.00")],
      expenses: [exp("rent", "2026-12-01", "2026-12-01", "100.00")],
    });
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day: profitLineFromResult(r, effectiveTaxRate(Money.of("200"), 1, DEFAULT_CORPORATE_TAX)),
      salesHtByHour: Array<string | null>(24).fill(null),
      untimedHt: "1000.00",
      staffMinutes: staffMinutesByHour([{ start: "12:00", end: "13:00" }]),
      taxRatePct: "15",
    });
    expect(h.warnings[0]).toContain("(100 % du CA)");
  });

  it("gardent leur part des charges : heures + ligne « sans heure » = journée", () => {
    const period = { from: "2026-12-01", to: "2026-12-01" };
    const r = computeOperatingResult({
      period,
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-12-01", "250.00"), sale("2026-12-01", "750.00")],
      expenses: [
        exp("food", "2026-12-01", "2026-12-01", "300.00"),
        exp("payroll", "2026-12-01", "2026-12-01", "400.00"),
        exp("rent", "2026-12-01", "2026-12-01", "100.00"),
      ],
    });
    const day = profitLineFromResult(r, effectiveTaxRate(Money.of("200"), 1, DEFAULT_CORPORATE_TAX));
    const sales = Array<string | null>(24).fill(null);
    sales[12] = "250.00";
    const h = computeHourlyProfit({
      date: "2026-12-01",
      day,
      salesHtByHour: sales,
      untimedHt: "750.00",
      staffMinutes: staffMinutesByHour([{ start: "12:00", end: "13:00" }]),
      taxRatePct: "15",
    });
    const line = h.rows[0]!.line;
    expect([
      line.revenueHt.value,
      line.costOfGoods.value,
      line.payroll.value,
      line.otherCharges.value,
      line.profitBeforeTax.value,
    ]).toEqual(["250.00", "75.00", "100.00", "25.00", "50.00"]);
    expect(h.untimedRow!.profitBeforeTax.value).toBe("150.00");
    expect(h.warnings[0]).toMatch(/75 % du CA/);
  });
});
