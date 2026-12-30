import { absenceDays, absenceRanges } from "@/lib/team/month-close";
import { splitWeek, splitWithRest } from "@/lib/team/payroll";
import { describe, expect, it } from "vitest";
import {
  computeCp,
  computeRc,
  cpDayValue,
  fmtDays,
  fmtRestHours,
  overtimeRestMinutes,
  payslipBalanceGap,
  periodStartOf,
  settledThrough,
} from "@/lib/team/leave";

const cdi = (startDate: string, weeklyHours = "35", endDate: string | null = null) => ({
  kind: "cdi",
  startDate,
  endDate,
  weeklyHours,
});
const days = (from: string, n: number, kind = "conge_paye", part = "journee") =>
  Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10),
    kind,
    part,
  }));

describe("période d'acquisition", () => {
  it("du 1er juin au 31 mai", () => {
    expect(periodStartOf("2026-11-30")).toBe("2026-06-01");
    expect(periodStartOf("2026-05-31")).toBe("2025-06-01");
    expect(periodStartOf("2026-06-01")).toBe("2026-06-01");
  });
});

describe("congés payés", () => {
  it("2,5 jours ouvrables par mois terminé ; 25/12 en jours ouvrés", () => {
    const o = computeCp({
      contracts: [cdi("2025-01-01")],
      absences: [],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    expect(o).toMatchObject({
      eligible: true,
      periodStart: "2026-06-01",
      countedThrough: "2026-10-31",
      acquiredCur: "12.50",
      balanceCur: "12.50",
    });
    // Période juin 2025-mai 2026 : 12 mois sur 12 → 30 j (reportés) ; janvier-mai 2025 : 12,5 → arrondi 13.
    expect(o.periods[0]).toMatchObject({ start: "2024-06-01", acquiredRaw: "12.50", acquired: "13.00", rounded: true });
    expect(o.acquiredPrev).toBe("43.00");
    const w = computeCp({
      contracts: [cdi("2026-06-01")],
      absences: [],
      adjustments: [],
      unit: "ouvres",
      today: "2026-11-30",
    });
    // Comme l'écran d'origine : 10,4 j au 30/11 (5 mois × 25/12).
    expect(w.acquiredCur).toBe("10.42");
    expect(fmtDays(w.acquiredCur)).toBe("10,42 j");
  });

  it("prorata à l'embauche, extras exclus, contrat futur sans droit", () => {
    const r = computeCp({
      contracts: [cdi("2026-10-17")],
      absences: [],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    // 15 jours sur 31 en octobre.
    expect(r.acquiredCur).toBe("1.21");
    expect(
      computeCp({
        contracts: [{ kind: "extra", startDate: "2026-01-01", endDate: null, weeklyHours: null }],
        absences: [],
        adjustments: [],
        unit: "ouvrables",
        today: "2026-11-30",
      }).eligible,
    ).toBe(false);
    expect(
      computeCp({ contracts: [], absences: [], adjustments: [], unit: "ouvrables", today: "2026-11-30" }).eligible,
    ).toBe(false);
  });

  it("C10-097 : embauche signée pour après le 31 mai, compteurs à zéro au lieu d'une page en panne", () => {
    for (const today of ["2026-04-20", "2026-05-31"]) {
      const c = computeCp({
        contracts: [cdi("2026-06-15")],
        absences: days("2026-08-03", 2),
        adjustments: [],
        unit: "ouvrables",
        today,
      });
      expect(c).toMatchObject({ eligible: true, periodStart: "2025-06-01", total: "0.00", upcoming: "2.00" });
      expect(c.periods).toHaveLength(1);
    }
  });

  it("C10-096 : un mois sous contrat entier compte pareil d'un seul contrat ou de deux qui se suivent", () => {
    for (const absences of [[], days("2025-09-10", 5, "sans_solde"), days("2025-09-30", 3, "maladie", "matin")]) {
      const base = { absences, adjustments: [], unit: "ouvres" as const, today: "2026-02-10" };
      const seul = computeCp({ ...base, contracts: [cdi("2025-06-01")] });
      const suite = computeCp({ ...base, contracts: [cdi("2025-06-01", "35", "2025-09-15"), cdi("2025-09-16")] });
      expect(suite).toEqual(seul);
    }
  });

  it("CP pris : N-1 d'abord, puis N ; dimanche non décompté ; à venir et prévisionnel", () => {
    // Lundi 6 juillet 2026 → dimanche 12 : 6 jours ouvrables.
    const r = computeCp({
      contracts: [cdi("2025-06-01")],
      absences: [...days("2026-07-06", 7), ...days("2026-12-14", 2)],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    expect(r).toMatchObject({
      acquiredPrev: "30.00",
      takenPrev: "6.00",
      balancePrev: "24.00",
      acquiredCur: "12.50",
      takenCur: "0.00",
      total: "36.50",
      upcoming: "2.00",
      projected: "34.50",
    });
    expect(cpDayValue({ date: "2026-07-11", kind: "conge_paye", part: "journee" }, "ouvres").toFixed(0)).toBe("0");
    expect(cpDayValue({ date: "2026-07-11", kind: "conge_paye", part: "journee" }, "ouvrables").toFixed(0)).toBe("1");
  });

  it("solde N négatif quand le salarié prend plus qu'acquis", () => {
    const r = computeCp({
      contracts: [cdi("2026-10-01")],
      absences: [...days("2026-11-02", 3), { date: "2026-11-05", kind: "conge_paye", part: "matin" }],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    expect(r).toMatchObject({
      acquiredPrev: "0.00",
      acquiredCur: "2.50",
      takenCur: "3.50",
      balanceCur: "-1.00",
      total: "-1.00",
    });
    expect(fmtDays(r.total)).toBe("-1 j");
  });

  it("absence injustifiée, mise à pied, grève, congé parental : pas de CP (RHP-09) ; accident du travail : assimilé", () => {
    for (const kind of [
      "absence_injustifiee",
      "mise_a_pied",
      "greve",
      "conge_parental",
      "presence_parentale",
      "proche_aidant",
      "conge_naissance_supp",
    ]) {
      const r = computeCp({
        contracts: [cdi("2026-01-01")],
        absences: days("2026-09-01", 30, kind),
        adjustments: [],
        unit: "ouvrables",
        today: "2026-11-30",
      });
      // 123 jours sous contrat et travaillés depuis juin : 4,39 mois de quatre semaines (L3141-4, C02-324).
      expect(r.acquiredCur, kind).toBe("10.98");
    }
    const at = computeCp({
      contracts: [cdi("2026-01-01")],
      absences: days("2026-09-01", 30, "accident_travail"),
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    expect(at.acquiredCur).toBe("12.50");
  });

  it("sans solde et maladie réduisent l'acquisition", () => {
    const sans = computeCp({
      contracts: [cdi("2026-01-01")],
      absences: days("2026-09-01", 30, "sans_solde"),
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    // Septembre entier sans solde : seules les semaines en plus des trois mois d'été restent.
    expect(sans.periods.at(-1)!.months.find((m) => m.month === "2026-09")).toMatchObject({
      acquired: "0.71",
      eligibleDays: "0.00",
      reducedDays: "30.00",
    });
    expect(sans.acquiredCur).toBe("10.98");
    expect(sans.periods.at(-1)!.keptByWeeks).toBe("0.98");
    const sick = computeCp({
      contracts: [cdi("2026-01-01")],
      absences: days("2026-09-01", 30, "maladie"),
      adjustments: [],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    // Septembre en arrêt : 2 jours au lieu de 2,5.
    expect(sick.periods.at(-1)!.months.find((m) => m.month === "2026-09")).toMatchObject({
      acquired: "2.00",
      reducedDays: "6.00",
    });
    expect(sick.acquiredCur).toBe("12.00");
  });

  it("plafond de 30 jours et reprise de solde", () => {
    const r = computeCp({
      contracts: [cdi("2026-06-01")],
      absences: [],
      adjustments: [
        { date: "2026-06-01", counter: "cp_n1", amount: "18.5" },
        { date: "2026-12-01", counter: "cp_n1", amount: "5" },
      ],
      unit: "ouvrables",
      today: "2026-11-30",
    });
    // La reprise datée après aujourd'hui n'est pas encore comptée.
    expect(r).toMatchObject({ acquiredPrev: "18.50", balancePrev: "18.50", total: "31.00" });
  });
});

describe("repos compensateur", () => {
  it("heures supplémentaires majorées converties en repos", () => {
    expect(overtimeRestMinutes(40 * 60)).toEqual({ overtimeMin: 300, creditMin: 4 * 66 + 72 });
    expect(overtimeRestMinutes(35 * 60)).toEqual({ overtimeMin: 0, creditMin: 0 });
  });

  it("seules les heures au-delà du contrat donnent du repos (v0.542, RH-01)", () => {
    // Contrat 39 h : ses 39 h sont payées dans le salaire, aucun repos.
    expect(overtimeRestMinutes(39 * 60, 39 * 60)).toEqual({ overtimeMin: 0, creditMin: 0 });
    // 40 h sur un contrat 39 h : la 40e heure, majorée de 20 %.
    expect(overtimeRestMinutes(40 * 60, 39 * 60)).toEqual({ overtimeMin: 60, creditMin: 72 });
    // Contrat 42 h : 44 h = 1 h à +20 % (43e) + 1 h à +50 % (44e).
    expect(overtimeRestMinutes(44 * 60, 42 * 60)).toEqual({ overtimeMin: 120, creditMin: 72 + 90 });
    // Temps partiel : le seuil reste 35 h (heures complémentaires, payées).
    expect(overtimeRestMinutes(36 * 60, 24 * 60)).toEqual({ overtimeMin: 60, creditMin: 66 });
  });

  it("acquis par semaine terminée, pris au planning (1/5 du contrat), désactivé par défaut", () => {
    const input = {
      contracts: [cdi("2026-01-01", "39")],
      weeks: [
        { monday: "2026-11-02", workedMin: 40 * 60 },
        { monday: "2026-11-30", workedMin: 45 * 60 },
      ],
      absences: [
        { date: "2026-11-20", kind: "recuperation", part: "journee" },
        { date: "2026-12-04", kind: "recuperation", part: "matin" },
      ],
      adjustments: [{ date: "2026-11-01", counter: "rc", amount: "2.5" }],
      today: "2026-11-30",
    };
    const on = computeRc({ ...input, overtimeAsRest: true });
    // Contrat 39 h (RH-01) : 40 h → 1 h à +20 % = 72 min ; + 150 de reprise − 468 (39 h / 5) pris ;
    // la semaine en cours ne compte pas.
    expect(on).toMatchObject({
      enabled: true,
      acquiredMin: 72,
      adjustmentsMin: 150,
      takenMin: 468,
      balanceMin: 72 + 150 - 468,
      upcomingMin: 234,
    });
    // Réglage décoché : le repos déjà acquis reste (C02-098) ; les semaines payées ne sont plus transmises par le service.
    const off = computeRc({ ...input, overtimeAsRest: false });
    expect(off).toMatchObject({ enabled: false, shown: true, acquiredMin: 72, balanceMin: 72 + 150 - 468 });
    const paid = computeRc({ ...input, weeks: [], overtimeAsRest: false });
    expect(paid).toMatchObject({ acquiredMin: 0, balanceMin: 150 - 468 });
    expect(fmtRestHours(-318)).toBe("-5 h 18");
  });
});

describe("heures sup converties en repos : hors des colonnes payées (v0.542, RH-02)", () => {
  it("contrat 39 h, 45 h faites : 36e-39e payées, 40e-45e en repos", () => {
    const split = splitWeek(45 * 60, 39 * 60);
    const r = splitWithRest(split, 39 * 60);
    expect(r.paid).toMatchObject({ ot10: 240, ot20: 0, ot50: 0 });
    expect(r.restMin).toBe(360);
    // Audit ChatGPT PEO-09 : repos équivalent majoré, identique au compteur Congés.
    expect(r.restCreditMin).toBe(240 * 1.2 + 120 * 1.5);
    expect(r.restCreditMin).toBe(overtimeRestMinutes(45 * 60, 39 * 60).creditMin);
  });
  it("contrat 35 h : toutes les heures sup en repos ; temps partiel : complémentaires payées", () => {
    expect(splitWithRest(splitWeek(40 * 60, 35 * 60), 35 * 60)).toMatchObject({ restMin: 300, paid: { ot10: 0 } });
    const part = splitWithRest(splitWeek(37 * 60, 30 * 60), 30 * 60);
    expect(part.paid.complementary).toBe(300);
    expect(part.restMin).toBe(120);
  });
  it("contrat 42 h, 44 h faites : 43e et 44e en repos", () => {
    const r = splitWithRest(splitWeek(44 * 60, 42 * 60), 42 * 60);
    expect(r.paid).toMatchObject({ ot10: 240, ot20: 180, ot50: 0 });
    expect(r.restMin).toBe(120);
  });
});

describe("absences de la fin de mois en plages de dates (v0.542, RH-04)", () => {
  it("jours qui se suivent = une plage ; jours isolés à part", () => {
    expect(absenceRanges(["2026-12-03", "2026-12-01", "2026-12-02", "2026-12-15"])).toBe("du 01/12 au 03/12, le 15/12");
    expect(absenceRanges(["2026-11-30", "2026-12-01"])).toBe("du 30/11 au 01/12");
  });
  it("demi-journée seule : le jour et la moitié sont dits (C02-244)", () => {
    const d = (date: string, part = "journee") => ({ date: `2026-12-${date}`, part });
    expect(absenceDays([d("09"), d("10", "matin")])).toBe("du 09/12 au 10/12, matin seulement le 10/12");
    expect(absenceDays([d("02", "apres_midi"), d("04", "apres_midi")])).toBe("le 02/12, le 04/12, après-midi");
    expect(absenceDays([d("10", "matin"), d("10", "apres_midi")])).toBe("le 10/12");
  });
});

describe("réembauche, repos anciens et solde du bulletin (audit 360°, tour 8)", () => {
  const base = { absences: [], adjustments: [], unit: "ouvrables" as const, today: "2026-11-30" };

  it("C02-039 : un salarié réembauché après une interruption repart de zéro", () => {
    const r = computeCp({
      ...base,
      contracts: [cdi("2024-06-01", "35", "2025-12-31"), cdi("2026-09-01")],
      absences: days("2025-07-07", 3),
      adjustments: [{ date: "2025-06-01", counter: "cp_n1", amount: "10" }],
    });
    expect(r).toMatchObject({ settledOn: "2025-12-31", acquiredPrev: "0.00", acquiredCur: "5.00", total: "5.00" });
    expect(r.periods).toHaveLength(1);
  });

  it("un CDD suivi d'un CDI le lendemain, ou un contrat à venir, ne remet rien à zéro", () => {
    const suite = [cdi("2026-06-01", "35", "2026-08-31"), cdi("2026-09-01")];
    expect(computeCp({ ...base, contracts: suite })).toMatchObject({ settledOn: null, total: "12.50" });
    const futur = [cdi("2026-06-01", "35", "2026-10-31"), cdi("2027-01-04")];
    expect(computeCp({ ...base, contracts: futur })).toMatchObject({ settledOn: null, total: "12.50" });
    expect(settledThrough(futur, "2027-01-04")).toBe("2026-10-31");
    // Avenant enregistré pendant un contrat sans fin : aucune interruption.
    expect(settledThrough([cdi("2024-01-01"), cdi("2026-02-01")], "2026-11-30")).toBeNull();
    // Contrat court à l'intérieur d'un plus long.
    expect(
      settledThrough(
        [cdi("2026-01-01", "35", "2026-08-31"), cdi("2026-02-01", "35", "2026-02-28"), cdi("2026-09-01")],
        "2026-11-30",
      ),
    ).toBeNull();
  });

  it("le repos compensateur du contrat précédent ne revient pas non plus", () => {
    const r = computeRc({
      contracts: [cdi("2025-01-01", "35", "2025-12-31"), cdi("2026-09-01")],
      weeks: [
        { monday: "2025-11-03", workedMin: 40 * 60 },
        { monday: "2026-10-05", workedMin: 36 * 60 },
      ],
      absences: days("2025-12-01", 1, "recuperation"),
      adjustments: [{ date: "2025-06-01", counter: "rc", amount: "5" }],
      overtimeAsRest: true,
      today: "2026-11-30",
    });
    expect(r).toMatchObject({ acquiredMin: 66, takenMin: 0, adjustmentsMin: 0, balanceMin: 66 });
  });

  it("C02-041 : embauche ancienne sans reprise = solde à confirmer, puis exactement celui du bulletin", () => {
    const input = {
      ...base,
      contracts: [cdi("2021-06-01")],
      absences: days("2026-07-06", 6),
    };
    const avant = computeCp(input);
    expect(avant).toMatchObject({ balancePrev: "144.00", toConfirm: true });
    for (const [balancePrev, balanceCur] of [
      ["12.5", "12.5"],
      ["0", "10"],
      ["0", "-2"],
      ["35", "7.5"],
    ] as const) {
      const gap = payslipBalanceGap({ ...input, month: "2026-10", balancePrev, balanceCur })!;
      expect(gap.date).toBe("2026-10-31");
      const adjustments = [
        { date: gap.date, counter: "cp_n1", amount: gap.prev },
        { date: gap.date, counter: "cp_n", amount: gap.cur },
      ];
      const apres = computeCp({ ...input, adjustments });
      expect(Number(apres.balancePrev)).toBe(Number(balancePrev));
      expect(Number(apres.balanceCur)).toBe(Number(balanceCur));
      expect(apres.toConfirm).toBe(false);
      const encore = payslipBalanceGap({ ...input, adjustments, month: "2026-10", balancePrev, balanceCur })!;
      expect([Number(encore.prev), Number(encore.cur)]).toEqual([0, 0]);
    }
  });

  it("bulletin de mai (fin de période) et bulletin d'avant l'embauche", () => {
    const input = { ...base, contracts: [cdi("2023-06-01")] };
    const gap = payslipBalanceGap({ ...input, month: "2026-05", balancePrev: "4", balanceCur: "30" })!;
    const r = computeCp({
      ...input,
      adjustments: [
        { date: gap.date, counter: "cp_n1", amount: gap.prev },
        { date: gap.date, counter: "cp_n", amount: gap.cur },
      ],
    });
    // Au 1er juin, les deux soldes de mai deviennent le N-1.
    expect(r).toMatchObject({ balancePrev: "34.00", balanceCur: "12.50" });
    expect(payslipBalanceGap({ ...input, month: "2023-05", balancePrev: "0", balanceCur: "0" })).toBeNull();
  });
});
