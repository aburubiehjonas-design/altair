import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/bank/statement";
import {
  DEFAULT_CORPORATE_TAX,
  Money,
  computeHourlyProfit,
  computeOperatingResult,
  computeServerProductivity,
  effectiveTaxRate,
  isoWeekday,
  profitLineFromResult,
  type DetailLineInput,
  type ExpenseInput,
  type Reliability,
  type ResolvedLink,
  type SaleInput,
  type WorkedDay,
} from "@/lib/finance";
import {
  chargeRateAt,
  dayGross,
  dayLoaded,
  mondayKey,
  payrollInjectable,
  weakestReliability,
  type ChargeRateVersion,
  type PayrollDayInput,
} from "@/lib/finance/payroll-cost-commun";
import { weakestRel } from "@/lib/finance/payroll-tracking-commun";
import {
  fmtCount,
  gridSummary,
  rowCounts,
  type MonthGridCell,
  type MonthGridInput,
} from "@/lib/team/planning-month-grille";
import { detectPeriod } from "@/lib/team/payslip-split";

/** Résultat à l'heure, serveurs, masse salariale et tableau du mois, à chaque limite. Données fictives, attendus à la main. */
describe("résultat à l'heure", () => {
  const jour = "2026-12-01";
  const vente = (amountHt: string, covers: number | null = null): SaleInput => ({
    id: `s-${amountHt}`,
    businessDate: jour,
    amountHt,
    amountTtc: amountHt,
    covers,
    status: "real_unvalidated",
    batchId: "b1",
  });
  const charge = (category: ExpenseInput["category"], amountHt: string): ExpenseInput => ({
    id: category,
    category,
    periodStart: jour,
    periodEnd: jour,
    amountHt,
    status: "real_unvalidated",
  });
  const resultat = (sales: SaleInput[]) =>
    computeOperatingResult({
      period: { from: jour, to: jour },
      now: "2026-12-02T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales,
      expenses: [charge("payroll", "300.00")],
    });
  it("salaires répartis selon les minutes de présence, sinon à parts égales", () => {
    const heures = (presence: Record<number, number>) => {
      const staffMinutes = Array<number>(24).fill(0);
      for (const [h, m] of Object.entries(presence)) staffMinutes[Number(h)] = m;
      const salesHtByHour = Array<string | null>(24).fill(null);
      salesHtByHour[12] = salesHtByHour[13] = "500";
      const r = computeHourlyProfit({
        date: jour,
        day: profitLineFromResult(
          resultat([vente("500"), { ...vente("500"), id: "b" }]),
          effectiveTaxRate(Money.of("0"), 1, DEFAULT_CORPORATE_TAX),
        ),
        salesHtByHour,
        untimedHt: "0",
        staffMinutes,
        taxRatePct: null,
      });
      return r.rows.map((x) => [x.hour, x.line.payroll.value]);
    };
    expect(heures({ 12: 60, 13: 20 })).toEqual([
      [12, "225.00"],
      [13, "75.00"],
    ]);
    expect(heures({ 11: 40, 12: 60 })).toEqual([
      [11, "120.00"],
      [12, "180.00"],
      [13, "0.00"],
    ]);
    expect(heures({})).toEqual([
      [12, "150.00"],
      [13, "150.00"],
    ]);
  });
  it("lignes de vente sans nombre de couverts : comptées et dites", () => {
    const c = (...l: (number | null)[]) => resultat(l.map((n, i) => ({ ...vente("10", n), id: `${i}` }))).covers;
    expect(c(2, null, null)).toMatchObject({ value: "2", reliability: "medium" });
    expect(c(2, null, null).warnings).toEqual(["2 lignes de vente sans nombre de couverts."]);
    expect(c(2, 3)).toMatchObject({ value: "5", reliability: "high", warnings: [] });
    expect(c(null)).toMatchObject({ value: null, reliability: "none" });
  });
});

describe("ventes par heure d'un serveur", () => {
  const ligne = (
    serverName: string,
    businessDate = "2026-11-02",
    o: Partial<DetailLineInput> = {},
  ): DetailLineInput => ({
    id: `${serverName}${businessDate}`,
    establishmentId: "E",
    businessDate,
    ticketRef: serverName,
    amountHt: "100",
    vatRate: "0.1000",
    vatAmount: "10",
    amountTtc: "110",
    covers: null,
    paymentMethod: null,
    status: "real_unvalidated",
    batchId: "b",
    formatVersion: 2,
    serverName,
    ...o,
  });
  const lien = (serverKey: string, employeeId: string | null = serverKey): ResolvedLink => ({
    establishmentId: "E",
    serverKey,
    serverLabel: serverKey,
    employeeId,
    source: employeeId ? "auto" : "none",
    candidates: [],
  });
  const fait = (
    employeeId: string,
    minutes: number,
    method: WorkedDay["method"] = "validated",
    date = "2026-11-02",
  ) => ({
    establishmentId: "E",
    employeeId,
    date,
    minutes,
    method,
  });
  const calc = (lines: DetailLineInput[], days: WorkedDay[], links = ["a", "b", "c"].map((k) => lien(k))) =>
    computeServerProductivity({
      period: { from: "2026-11-01", to: "2026-11-30" },
      lines,
      links,
      days,
      lastSyncAt: null,
      isDemo: false,
    });
  it("fiabilité des heures : validées, mêlées au planning, planning seul, aucune", () => {
    const rel = (...days: WorkedDay[]) => calc([ligne("a")], days)[0]!.minutes;
    expect(rel(fait("a", 60)).reliability).toBe("high");
    expect(rel(fait("a", 60, "clock")).reliability).toBe("high");
    expect(rel(fait("a", 60), fait("a", 30, "planning")).reliability).toBe("medium");
    expect(rel(fait("a", 60), fait("a", 30, "planning")).warnings[0]).toContain("33 % des heures");
    expect(rel(fait("a", 60, "planning")).reliability).toBe("low");
    expect(rel()).toMatchObject({ value: null, reliability: "none", status: "missing" });
    expect(rel().warnings[0]).toContain("Aucune heure validée");
  });
  it("heures d'un jour sans vente : mises de côté et dites, une seule minute comprise", () => {
    const [r] = calc(
      [ligne("a")],
      [fait("a", 60), fait("a", 65, "validated", "2026-11-05"), fait("a", 1, "validated", "2026-11-06")],
    );
    expect(r!.minutes.value).toBe("60");
    expect(r!.htPerHour.value).toBe("100.00");
    expect(r!.minutes.warnings.join()).toContain("1 h 06 sur 2 jours sans vente");
    expect(calc([ligne("a")], [fait("a", 60), fait("a", 0, "validated", "2026-11-05")])[0]!.minutes.warnings).toEqual(
      [],
    );
  });
  it("classement par vente à l'heure, puis par ventes ; rang 0 sans heures", () => {
    const l = [
      ligne("a"),
      ligne("b"),
      ligne("c", "2026-11-02", { amountHt: "20" }),
      ligne("d", "2026-11-02", { amountHt: "900" }),
    ];
    expect(calc(l, [fait("a", 120), fait("b", 60)]).map((r) => [r.serverKey, r.rank, r.ticketsPerHour.value])).toEqual([
      ["b", 1, "1.00"],
      ["a", 2, "0.50"],
      ["d", 0, null],
      ["c", 0, null],
    ]);
    expect(calc([ligne("a", "2026-10-31"), ligne("a", "2026-12-01")], [])).toEqual([]);
    expect(calc([ligne("a", "2026-11-01"), ligne("a", "2026-11-30")], [])[0]!.ht.value).toBe("200.00");
  });
});

describe("masse salariale : règles communes", () => {
  const taux = (effectiveFrom: string, employerChargePct: string | null, establishmentId = "E"): ChargeRateVersion => ({
    establishmentId,
    effectiveFrom,
    employerChargePct,
    sourceNote: null,
  });
  const jour = (o: Partial<PayrollDayInput> = {}) =>
    ({ establishmentId: "E", employeeId: "a", date: "2026-02-01", minutes: 60, rate: "12", ...o }) as PayrollDayInput;
  it("coefficient en vigueur le jour même, le plus récent, du bon restaurant", () => {
    const v = [
      taux("2026-01-01", "40"),
      taux("2026-02-01", "42"),
      taux("2026-03-01", null),
      taux("2026-01-15", "9", "F"),
    ];
    const a = (d: string) => chargeRateAt(v, "E", d)?.employerChargePct ?? null;
    expect([a("2025-12-31"), a("2026-01-31"), a("2026-02-01"), a("2026-03-01")]).toEqual([null, "40", "42", "42"]);
  });
  it("reprise dans le résultat : au moins un jour payé, tous avec un coefficient", () => {
    const v = [taux("2026-02-01", "40")];
    const ok = (days: PayrollDayInput[], ...remplaces: string[]) => payrollInjectable(days, v)("E", new Set(remplaces));
    expect(ok([jour()])).toBe(true);
    expect([
      ok([]),
      ok([jour({ establishmentId: "F" })]),
      ok([jour({ minutes: 0 })]),
      ok([jour({ rate: null })]),
    ]).toEqual([false, false, false, false]);
    const avant = jour({ date: "2026-01-31" });
    expect([ok([jour(), avant]), ok([jour(), avant], "2026-01-31"), ok([jour()], "2026-02-01")]).toEqual([
      false,
      true,
      false,
    ]);
    expect(ok([jour(), { ...avant, minutes: 0 }, { ...avant, rate: null }])).toBe(true);
  });
  it("coût d'une journée et lundi de la semaine", () => {
    // 90 minutes à 12,50 € : 18,75 ; × 1,4 = 26,25.
    expect([dayGross("12.5", 90).toString(), dayLoaded("12.5", 90, "40").toString()]).toEqual(["18.75", "26.25"]);
    expect(["2026-12-14", "2026-12-20", "2026-12-21"].map(mondayKey)).toEqual([
      "2026-12-14",
      "2026-12-14",
      "2026-12-21",
    ]);
    expect(["2026-12-14", "2026-12-19", "2026-12-20"].map(isoWeekday)).toEqual([1, 6, 7]);
  });
  it("la fiabilité la plus faible l'emporte", () => {
    const ordre: Reliability[] = ["none", "low", "medium", "high"];
    for (const [i, a] of ordre.entries())
      for (const [j, b] of ordre.entries()) {
        expect(weakestRel(a, b)).toBe(ordre[Math.min(i, j)]);
        expect(weakestReliability([a, b])).toBe(ordre[Math.min(i, j)]);
      }
  });
});

describe("tableau du mois", () => {
  const c = (style: string, o: object = {}) => ({ style, ...o }) as unknown as MonthGridCell;
  const ligne = (cells: MonthGridCell[], workedDays: number, o = {}) => ({ cells, workedDays, ...o });
  const lire = (...rows: ReturnType<typeof ligne>[]) =>
    gridSummary({ groups: [{ rows }] } as unknown as MonthGridInput);
  it("jours par code, demi-journées comprises", () => {
    const n = rowCounts([
      c("rest"),
      c("repos_hebdo"),
      c("conge_paye", { halfDay: true }),
      c("work", { half: "maladie" }),
      c("work", { counts: { maladie: 0.5, formation: 1 }, half: "greve" }),
      c("off"),
      c("jamais_vu"),
    ]);
    expect([...n]).toEqual([
      ["R", 2],
      ["CP", 0.5],
      ["AM", 1],
      ["FO", 1],
      ["AU", 1],
    ]);
    expect([fmtCount(0), fmtCount(1.5), fmtCount(3)]).toEqual(["", "1,5", "3"]);
  });
  it("totaux de l'équipe et colonnes montrées seulement quand elles servent", () => {
    const s = lire(ligne([c("work"), c("rest")], 12, { meals: 3 }), ligne([c("rest"), c("greve")], 7.5, { meals: 4 }));
    expect([s.workedAll, s.sum("R"), s.sum("GR"), s.sum("CP"), s.mealsAll]).toEqual([19.5, 2, 1, 0, 7]);
    expect([s.hasMeals, s.hasAdvance, s.hasSeizure, s.hasSignature, s.hasBank, s.hasHalf]).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(s.rules.find((r) => r.code === "AN")?.days).toBe(7);
    expect(s.countCols.map((x) => x.code).slice(0, 3)).toEqual(["R", "CP", "AM"]);
    expect(s.countCols.at(-1)!.code).toBe("GR");
    expect(s.countCols.filter((x) => x.code === "R")).toHaveLength(1);
    const p = lire(ligne([c("work", { halfDay: true })], 1, { acompte: "50", saisie: "10", signature: {}, bank: 0 }));
    expect([p.hasMeals, p.hasAdvance, p.hasSeizure, p.hasSignature, p.hasBank, p.hasHalf]).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(p.rules.map((r) => r.code).slice(-2)).toEqual(["ACP", "SAS"]);
  });
});

describe("textes lus dans un fichier", () => {
  it("mois de paie : le plus fréquent, écrit de trois façons", () => {
    expect(detectPeriod("Période du 01/11/2026 au 30/11/2026")).toBe("2026-11");
    expect(detectPeriod("Bulletin de décembre 2026")).toBe("2026-12");
    expect(detectPeriod("Paie de 01/2026")).toBe("2026-01");
    expect([detectPeriod("Paie de 13/2026"), detectPeriod("Paie de 00/2026"), detectPeriod("Paie de 05/1999")]).toEqual(
      [null, null, null],
    );
    // Le mois du bulletin (3) passe devant un mois cité une fois (2).
    expect(detectPeriod("Congés de janvier 2026. Période du 01/11/2026 au 30/11/2026")).toBe("2026-11");
    expect(detectPeriod("rien")).toBeNull();
  });
  it("relevé OFX vide : dit à la ligne 1", () => {
    expect(parseStatement("a.ofx", "<OFX><STMTRS></STMTRS></OFX>").errors).toEqual([
      { line: 1, message: "Aucune opération trouvée dans le fichier OFX." },
    ]);
  });
});
