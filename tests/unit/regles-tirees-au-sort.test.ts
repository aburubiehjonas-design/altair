/**
 * Règles qu'une erreur glissée au hasard pouvait fausser sans qu'aucun essai ne le voie (C12-321), deuxième partie.
 * Résultats attendus calculés à la main ; données fictives uniquement.
 */
import { describe, expect, it } from "vitest";
import { D, StrategyInputError, computePayrollTracking, simulateHire, type StrategyBase } from "@/lib/finance";
import type { Figure } from "@/lib/finance";
import { labelMatcher } from "@/lib/finance/document-match";
import { measureRise } from "@/lib/finance/price-rise";
import { alignOnWhole, sumProfitLines, type ProfitLine } from "@/lib/finance/profit";
import { LECTURE_PAR_JOUR_MS, lectureDisponible, noterLecture } from "@/lib/purchasing/budget-lecture";
import { packInItemUnit } from "@/lib/purchasing/file-unit";
import { itemNeed } from "@/lib/purchasing/order-day";
import { filterProducts } from "@/lib/purchasing/product-filter";
import type { AutoEmployee, AutoPlanningInput } from "@/lib/team/auto-planning";
import { staffPlan } from "@/lib/team/auto-planning-personnes";
import { contractWarnings } from "@/lib/team/contract-checks";
import { minutesApart } from "@/lib/team/emargement";
import { mergeHirePieces, type PieceStatus } from "@/lib/team/inspection-pack";
import { leaveHolidayWarning } from "@/lib/team/leave-holidays";
import { monthChecks } from "@/lib/team/month-checks";
import { countrySuggestions } from "@/lib/team/nationalities";
import { detectPeriod } from "@/lib/team/payslip-split";
import { isShiftColor, parseTypedHours, weekDates, type PlannedShift } from "@/lib/team/planning";
import { contractCell } from "@/lib/team/register-csv";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";

describe("planning proposé : qui peut prendre un shift", () => {
  const LUNDI = "2026-12-07";
  const jours = weekDates(LUNDI);
  const alice: AutoEmployee = { id: "a", name: "Alice", team: "Salle", contractMinutes: 2100, activeDays: jours };
  const poste = (date: string, startTime: string, endTime: string): PlannedShift => ({
    id: `${date}${startTime}`,
    employeeId: "a",
    team: "Salle",
    date,
    startTime,
    endTime,
    breakMinutes: 0,
  });
  const peut = (dejaPoses: PlannedShift[], date: string, startTime: string, endTime: string) => {
    const input: AutoPlanningInput = {
      monday: LUNDI,
      days: [],
      targetProductivityHt: null,
      historyRevenueHt: null,
      history: [],
      historyWeeks: 0,
      employees: [alice],
      existing: dejaPoses,
      previousDay: [],
      absences: [],
    };
    return staffPlan(input).canTake(alice, date, { team: "Salle", startTime, endTime, breakMinutes: 0, tag: null });
  };
  const [lun, mar, mer, jeu, ven, sam] = jours as [string, string, string, string, string, string];

  it("jamais un jour hors contrat", () => {
    const partie = { ...alice, activeDays: [mar] };
    const essai = (date: string) =>
      staffPlan({
        monday: LUNDI,
        days: [],
        targetProductivityHt: null,
        historyRevenueHt: null,
        history: [],
        historyWeeks: 0,
        employees: [partie],
        existing: [],
        previousDay: [],
        absences: [],
      }).canTake(partie, date, { team: "Salle", startTime: "11:00", endTime: "15:00", breakMinutes: 0, tag: null });
    expect([essai(lun), essai(mar)]).toEqual([false, true]);
  });
  it("11 h de repos depuis la veille : 11 h pile oui, une minute de moins non", () => {
    expect(peut([poste(lun, "18:00", "23:00")], mar, "10:00", "14:00")).toBe(true);
    expect(peut([poste(lun, "18:00", "23:00")], mar, "09:59", "14:00")).toBe(false);
  });
  it("11 h de repos avant le lendemain déjà planifié : même règle dans l'autre sens", () => {
    expect(peut([poste(mar, "10:00", "14:00")], lun, "18:00", "23:00")).toBe(true);
    expect(peut([poste(mar, "09:59", "14:00")], lun, "18:00", "23:00")).toBe(false);
  });
  it("un sixième jour jamais, un second service un jour déjà travaillé oui", () => {
    const cinq = [lun, mar, mer, jeu, ven].map((d) => poste(d, "11:00", "15:00"));
    expect(peut(cinq, sam, "11:00", "15:00")).toBe(false);
    expect(peut(cinq, ven, "18:00", "22:00")).toBe(true);
    expect(peut(cinq.slice(0, 4), sam, "11:00", "15:00")).toBe(true);
  });
  it("deux services le même jour : 13 h du premier début à la dernière fin, jamais l'un sur l'autre", () => {
    expect(peut([poste(lun, "10:00", "14:00")], lun, "19:00", "23:00")).toBe(true);
    expect(peut([poste(lun, "10:00", "14:00")], lun, "19:00", "23:01")).toBe(false);
    expect(peut([poste(lun, "10:00", "14:00")], lun, "14:00", "18:00")).toBe(true);
    expect(peut([poste(lun, "10:00", "14:00")], lun, "13:59", "18:00")).toBe(false);
  });
  it("48 h dans la semaine : 48 h pile oui, une minute de plus non", () => {
    const quatre = [lun, mar, mer, jeu].map((d) => poste(d, "10:00", "20:00"));
    expect(peut(quatre, ven, "10:00", "18:00")).toBe(true);
    expect(peut(quatre, ven, "10:00", "18:01")).toBe(false);
  });
});

describe("contrats : période d'essai d'un CDI, dernier jour permis", () => {
  const alerte = (category: string, trialEndDate: string) =>
    contractWarnings({
      kind: "cdi",
      category,
      startDate: "2026-03-01",
      endDate: null,
      trialEndDate,
      weeklyHours: "35",
    }).length > 0;
  it.each([
    ["employe", "2026-04-30", "2026-05-01"],
    ["agent_maitrise", "2026-05-31", "2026-06-01"],
    ["cadre", "2026-06-30", "2026-07-01"],
  ])("%s : jusqu'au %s, pas jusqu'au %s", (category, permis, trop) => {
    expect(alerte(category, permis)).toBe(false);
    expect(alerte(category, trop)).toBe(true);
  });
});

describe("RH : textes et heures lus par le responsable", () => {
  it("un ou plusieurs jours fériés dans un congé", () => {
    const noel = { date: "2026-12-25", label: "Noël" },
      an = { date: "2027-01-01", label: "Jour de l'an" };
    expect(leaveHolidayWarning([])).toBe("");
    expect(leaveHolidayWarning([noel])).toMatch(/^vendredi 25 décembre \(Noël\) est compté comme un congé\./);
    expect(leaveHolidayWarning([noel, an])).toMatch(
      /^vendredi 25 décembre \(Noël\) et vendredi 1er janvier \(Jour de l'an\) sont comptés comme des congés\./,
    );
  });
  it("heures tapées : 24 h vaut minuit, 24 h 30, 25 h et 9 h 60 n'existent pas", () => {
    expect(parseTypedHours("18-24")).toEqual({ startTime: "18:00", endTime: "00:00" });
    expect(parseTypedHours("10h30-23h59")).toEqual({ startTime: "10:30", endTime: "23:59" });
    for (const faux of ["18-25", "18h-24h30", "9h60-12h"]) expect(parseTypedHours(faux)).toBeNull();
  });
  it("écart avec l'heure prévue de part et d'autre de 5 h du matin", () => {
    expect(minutesApart("05:30", "04:55")).toBe(-35);
    expect(minutesApart("04:55", "05:30")).toBe(35);
    // 20 h d'écart pile : gardées ; une minute de plus : lue de l'autre côté de 5 h.
    expect(minutesApart("05:00", "01:00")).toBe(1200);
    expect(minutesApart("05:00", "01:01")).toBe(-239);
    expect(minutesApart("01:00", "05:00")).toBe(-1200);
    expect(minutesApart("01:01", "05:00")).toBe(239);
  });
  it("shifts après la fin du contrat : cinq dates, puis le nombre des autres", () => {
    const detail = (n: number) =>
      monthChecks({
        establishmentId: "e1",
        month: "2026-11",
        plannedOnly: [],
        pendingClock: 0,
        noShows: [],
        withoutContract: [],
        withoutHours: [],
        pendingAdvances: 0,
        sickness: [],
        entriesWithoutDpae: [],
        exits: [],
        afterEnd: [{ id: "a", name: "Léo", days: Array.from({ length: n }, (_, i) => `2026-11-0${i + 1}`) }],
      }).find((c) => c.key === "apres-contrat")!.detail;
    expect(detail(5)).toContain("Léo (01/11, 02/11, 03/11, 04/11, 05/11) :");
    expect(detail(7)).toContain("Léo (01/11, 02/11, 03/11, 04/11, 05/11 et 2 autres) :");
  });
  it("registre : le temps partiel est noté quand il commence, puis quand il finit", () => {
    const cellule = (...heures: [string, string][]) =>
      contractCell({
        c: { kind: "cdi" },
        steps: heures.map(([from, weeklyHours]) => ({ from, weeklyHours, kind: "cdi" })),
      } as unknown as Parameters<typeof contractCell>[0]);
    expect(cellule(["2026-01-01", "35"])).toBe("CDI");
    expect(cellule(["2026-01-01", "24"], ["2026-03-01", "28"])).toBe("CDI · salarié à temps partiel");
    expect(cellule(["2026-01-01", "35"], ["2026-03-01", "24"], ["2026-06-01", "35"])).toBe(
      "CDI · salarié à temps partiel depuis le 01/03/2026 · temps complet depuis le 01/06/2026",
    );
  });
});

describe("masse salariale : même jour dans deux restaurants", () => {
  it("la majoration du jour est partagée selon les heures faites dans chacun", () => {
    const jour = (date: string, minutes: number) => ({
      establishmentId: "ici",
      employeeId: "eva",
      team: "Salle",
      date,
      minutes,
      rate: "12",
      contractWeeklyMinutes: 2100,
      method: "validated" as const,
    });
    const t = computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-08" },
      today: "2026-11-08",
      planned: [],
      // 32 h du lundi au jeudi ici, puis vendredi 4 h ici et 4 h ailleurs : 40 h, dont 5 h au-delà de 35 h.
      actual: [...["02", "03", "04", "05"].map((d) => jour(`2026-11-${d}`, 480)), jour("2026-11-06", 240)],
      elsewhere: [{ employeeId: "eva", date: "2026-11-06", minutes: 240 }],
      versions: [
        { establishmentId: "ici", effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: "Fictif" },
      ],
      salesByDay: new Map(),
      threshold: null,
      pendingClock: 0,
      paidLeavePct: "0",
      isDemo: false,
      now: "2026-11-08T12:00:00.000Z",
    });
    // Vendredi : 3 h normales, 4 h à +10 % (35 à 39 h), 1 h à +20 % ; la moitié ici.
    // Brut ici : 32 × 12 + (3 + 4 × 1,10 + 1 × 1,20) × 12 ÷ 2 = 384 + 51,60 = 435,60 ; × 1,40 = 609,84.
    expect(t.actualLoaded.value).toBe("609.84");
    expect(t.warnings.join(" ")).toMatch(/2 h 30 réalisées avec majoration/);
  });
});

describe("finance : bénéfice de plusieurs sociétés", () => {
  const fig = (value: string | null): Figure => ({
    key: "k",
    label: "l",
    value,
    unit: "EUR",
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : "medium",
    formula: "f",
    sources: [],
    period: { from: "2026-12-01", to: "2026-12-31" },
    lastSyncAt: null,
    computedAt: "2026-12-31T00:00:00Z",
    validation: "not_applicable",
    evidence: [],
    warnings: [],
    isDemo: false,
  });
  const ligne = (ca: string | null, avant: string | null, impot: string | null, apres: string | null): ProfitLine => ({
    revenueHt: fig(ca),
    costOfGoods: fig(null),
    payroll: fig(null),
    otherCharges: fig(null),
    profitBeforeTax: fig(avant),
    tax: fig(impot),
    profitAfterTax: fig(apres),
    netMargin: fig(null),
  });
  it("marge nette : 150 ÷ 2 000 = 7,5 % ; sans ventes, « Donnée manquante »", () => {
    const s = sumProfitLines([ligne("1000", "120", "20", "100"), ligne("1000", "60", "10", "50")]);
    expect(s.netMargin).toMatchObject({ status: "estimated" });
    expect(Number(s.netMargin.value)).toBe(7.5);
    const sansVentes = sumProfitLines([ligne(null, "-50", "0", "-50"), ligne(null, "-10", "0", "-10")]);
    expect(sansVentes.netMargin).toMatchObject({ value: null, status: "missing" });
    const zero = sumProfitLines([ligne("0", "-50", "0", "-50"), ligne("0", "-10", "0", "-10")]);
    expect(zero.netMargin).toMatchObject({ value: null, status: "missing" });
  });
  it("total d'un bloc : l'après-impôt suit l'avant-impôt repris ; impôt inconnu, il ne change pas", () => {
    const somme = ligne("2000", "180.01", "30", "150.01");
    const a = alignOnWhole(somme, ligne("2000", "180.00", "31", "149"));
    expect([a.profitBeforeTax.value, a.tax.value, a.profitAfterTax.value]).toEqual(["180.00", "30", "150.00"]);
    const b = alignOnWhole(ligne("2000", "180.01", null, null), ligne("2000", "180.00", null, null));
    expect([b.profitBeforeTax.value, b.profitAfterTax.value]).toEqual(["180.00", null]);
  });
});

describe("finance : simuler une embauche", () => {
  const base: StrategyBase = {
    period: { from: "2026-09-01", to: "2026-11-30" },
    months: 3,
    revenueHt: "90000",
    covers: 3000,
    revenueStatus: "real_unvalidated",
    chargesByCategory: [
      { category: "food", amountHt: "27900" },
      { category: "payroll", amountHt: "30000" },
      { category: "rent", amountHt: "15000" },
    ],
    employerChargePct: "42",
    lastSyncAt: null,
    isDemo: false,
    now: "2026-12-01T00:00:00Z",
  };
  const apres = (b: StrategyBase, i: Parameters<typeof simulateHire>[1]) =>
    simulateHire(b, i).figures.find((f) => f.key === "hire_result_after")!.value;
  it("5 700 € par mois − 2 000 × 1,42 + 5 000 × 69 % = 6 310 € ; sans ventes connues, rien n'est affiché", () => {
    expect(apres(base, { grossMonthly: "2000", extraRevenueHt: "5000" })).toBe("6310.00");
    expect(apres({ ...base, revenueHt: null, revenueStatus: "missing" }, { grossMonthly: "2000" })).toBeNull();
    expect(apres(base, {})).toBeNull();
  });
  it("taux et heures bornés : la limite passe, au-delà le refus dit la limite", () => {
    expect(() => simulateHire(base, { grossMonthly: "2000", chargePct: "100" })).not.toThrow();
    expect(() => simulateHire(base, { grossMonthly: "2000", chargePct: "100,5" })).toThrow("au plus 100.");
    expect(() => simulateHire(base, { hourlyGross: "12", weeklyHours: "48" })).not.toThrow();
    expect(() => simulateHire(base, { hourlyGross: "12", weeklyHours: "49" })).toThrow(StrategyInputError);
  });
});

describe("achats : prix, libellés et recherche", () => {
  it("hausse : 10 → 12 = 20 % ; sans prix de référence ou sans dernier prix, « Donnée manquante »", () => {
    const p = (date: string, price: string) => ({ date, price, source: "facture" }) as never;
    const mesure = (reference: never | null, current: never | null) =>
      measureRise({ reference, current, windowStart: "2026-11-01" });
    expect(mesure(p("2026-10-01", "10"), p("2026-11-10", "12")).pct!.toFixed()).toBe("20");
    expect(mesure(null, p("2026-11-10", "12"))).toMatchObject({ pct: null });
    expect(mesure(p("2026-10-01", "10"), null)).toMatchObject({ pct: null });
  });
  it("ressemblance de deux libellés : 2 mots communs sur 2 et 3", () => {
    const m = labelMatcher([{ name: "Vinaigre balsamique" }, { name: "Filet poulet" }]);
    // (2 ÷ 2) × (2 ÷ 3)^0,25 = 0,9036.
    const r = m("Filet poulet fermier")!;
    expect(r.item.name).toBe("Filet poulet");
    expect(r.score).toBeCloseTo(0.9036, 4);
    // Un mot commun sur 2 et 3 : (1 ÷ 2) × (1 ÷ 3)^0,25 = 0,3799.
    expect(m("Filet cabillaud surgelé")!.score).toBeCloseTo(0.3799, 4);
  });
  it("recherche : le nom qui commence par le mot, puis le mot entier au milieu, puis le mot au milieu d'un autre", () => {
    const noms = (q: string) =>
      filterProducts([{ name: "Cailait" }, { name: "Café au lait" }, { name: "Lait entier" }], q).map((x) => x.name);
    expect(noms("lait")).toEqual(["Lait entier", "Café au lait", "Cailait"]);
  });
  it("colis de moins d'une unité : un paquet de 500 g contient 0,5 kg", () => {
    const fiche = { name: "Beurre", unit: "kg", packSize: null };
    expect(packInItemUnit("5", "Paquet 500 g", fiche, "10")).toEqual({ size: "0.5", doubt: false });
    expect(packInItemUnit("5", "Paquet 500 g", { ...fiche, packSize: "2" }, "2.5")).toEqual({
      size: "2",
      doubt: false,
    });
  });
});

describe("RH : suivi, dossier de contrôle et bulletins", () => {
  const lea: WatchEmployee = {
    id: "e1",
    name: "Léa Fictive",
    position: null,
    contract: { kind: "cdi", startDate: "2026-12-01", endDate: null, trialEndDate: null },
    hiredOn: "2026-12-01",
    dpaeMissing: false,
    workPermitExpiry: null,
    medicalVisitDate: "2026-12-01",
    medicalVisitNextDue: null,
    pendingSignatures: 0,
    cpPrevBalance: null,
    bankYearEnd: null,
  };
  const suivi = (o: Partial<WatchEmployee>, today: string) =>
    watchItems([{ ...lea, ...o }], today, { sensitive: true, yearEndBank: false });

  it("fin d'essai : aujourd'hui, demain, dans 2 jours", () => {
    const contract = { ...lea.contract!, trialEndDate: "2027-01-31" };
    const texte = (today: string) =>
      suivi({ contract }, today)
        .map((x) => x.detail)
        .join(" ");
    expect(texte("2027-01-31")).toContain("(aujourd'hui)");
    expect(texte("2027-01-30")).toContain("(demain)");
    expect(texte("2027-01-29")).toContain("(dans 2 j)");
  });
  it("forfait jours : prévenu à 210 jours, dépassé au-delà de 218", () => {
    const forfait = (jours: number) =>
      suivi({ dayRateHalves: jours * 2 }, "2026-12-15").find((x) => x.key === "forfait_jours-e1");
    expect(forfait(209.5)).toBeUndefined();
    expect(forfait(210)).toMatchObject({ severity: "bleu" });
    expect(forfait(218)).toMatchObject({ severity: "bleu" });
    expect(forfait(218.5)).toMatchObject({ severity: "orange" });
  });
  it("dossier de contrôle : quatre dates d'embauche écrites, « … » à partir de cinq", () => {
    const detail = (n: number) =>
      mergeHirePieces(
        Array.from({ length: n }, (_, i) => ({
          hiredOn: `2026-0${n - i}-01`,
          pieces: [{ code: "dpae", status: "manquant" as PieceStatus, detail: "" }] as never,
        })),
      )[0]!.detail;
    expect(detail(4)).toBe("4 embauches à vérifier : 01/01/2026, 01/02/2026, 01/03/2026, 01/04/2026");
    expect(detail(5)).toBe("5 embauches à vérifier : 01/01/2026, 01/02/2026, 01/03/2026, 01/04/2026…");
  });
  it("mois d'un bulletin : la période écrite l'emporte ; à égalité, le mois le plus récent", () => {
    expect(detectPeriod("Période du 01/10/2026 au 31/10/2026, versé en décembre 2026")).toBe("2026-10");
    expect(detectPeriod("Octobre 2026 puis novembre 2026")).toBe("2026-11");
    expect(detectPeriod("Novembre 2026 puis octobre 2026")).toBe("2026-11");
    expect(detectPeriod("Bulletin sans date")).toBeNull();
  });
  it("pays proposés : le début du nom d'abord, chaque pays une seule fois", () => {
    const pays = countrySuggestions("ni", "country", 50).map(([c]) => c);
    expect(pays[0]).toMatch(/^Ni/);
    expect(pays).toContain("Tunisie");
    expect(new Set(pays).size).toBe(pays.length);
  });
  it("couleur d'un shift : une de la liste, rien d'autre", () => {
    expect([isShiftColor("bleu"), isShiftColor("fluo"), isShiftColor(null)]).toEqual([true, false, false]);
  });
});

describe("achats : quantité proposée et lecture des mercuriales reçues", () => {
  it("aucune vente prévue : le stock minimum seul ne déclenche pas de commande par la prévision", () => {
    const besoin = (consommation: string) =>
      itemNeed({
        consumption: new D(consommation),
        stock: new D(0),
        incoming: new D(0),
        minStock: new D(5),
        targetStock: null,
        packSize: null,
      });
    expect(besoin("0")).toMatchObject({ units: null, basis: "aucune" });
    // 3 prévus + 5 de sécurité − 0 en stock.
    expect(besoin("3").units!.toFixed()).toBe("8");
  });
  it("30 minutes de lecture par adresse sur 24 h, sans gêner les autres adresses", () => {
    const t0 = Date.parse("2026-12-01T10:00:00Z"),
      apres = (ms: number) => new Date(t0 + ms);
    noterLecture("adresse-1", LECTURE_PAR_JOUR_MS - 1, apres(0));
    expect(lectureDisponible("adresse-1", apres(1000))).toBe(true);
    noterLecture("adresse-1", 1, apres(1000));
    expect(lectureDisponible("adresse-1", apres(2000))).toBe(false);
    expect(lectureDisponible("adresse-2", apres(2000))).toBe(true);
    expect(lectureDisponible("adresse-1", apres(86_399_999))).toBe(false);
    expect(lectureDisponible("adresse-1", apres(86_400_000))).toBe(true);
  });
});
