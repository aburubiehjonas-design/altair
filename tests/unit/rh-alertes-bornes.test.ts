import { describe, expect, it } from "vitest";
import {
  absenteeismRate,
  cpMonthChoices,
  cpMonthRow,
  parseSignedHours,
  sortWatchItems,
  watchItems,
  type WatchEmployee,
  type WatchItem,
} from "@/lib/team/rh";

/** Alertes RH le jour de chaque seuil et la veille : attendus écrits à la main (audit 360°, chantier 12, tour 160). */
const TODAY = "2026-12-08";
const cdi = { kind: "cdi", startDate: "2024-01-01", endDate: null, trialEndDate: null };
const emp = (o: Partial<WatchEmployee> = {}): WatchEmployee => ({
  id: "e1",
  name: "Léa Martin",
  position: null,
  contract: cdi,
  hiredOn: "2024-01-01",
  dpaeMissing: false,
  workPermitExpiry: null,
  medicalVisitDate: "2026-10-20",
  medicalVisitNextDue: null,
  pendingSignatures: 0,
  cpPrevBalance: null,
  bankYearEnd: null,
  ...o,
});
const team = (n: number, o: Partial<WatchEmployee>) =>
  Array.from({ length: n }, (_, i) => emp({ id: `e${i + 1}`, name: `P${i + 1}`, ...o }));
const watch = (list: WatchEmployee[], today = TODAY) =>
  watchItems(list, today, { sensitive: true, yearEndBank: true, establishmentId: "r1" });
const only = (o: Partial<WatchEmployee>, today = TODAY): WatchItem | null => {
  const items = watch([emp(o)], today);
  expect(items.length).toBeLessThan(2);
  return items[0] ?? null;
};
const level = (o: Partial<WatchEmployee>, today = TODAY) => only(o, today)?.severity ?? null;

it("un salarié en règle ne donne aucune alerte", () => {
  expect(watch([emp()])).toEqual([]);
});

describe("contrat et essai", () => {
  const trial = (trialEndDate: string) => ({ contract: { ...cdi, trialEndDate } });
  it.each([
    ["2026-12-07", null],
    ["2026-12-08", "rouge"],
    ["2026-12-15", "rouge"],
    ["2026-12-16", "orange"],
    ["2026-12-23", "orange"],
    ["2026-12-24", null],
  ])("essai fini le %s : %s", (end, severity) => {
    expect(level(trial(end))).toBe(severity);
  });
  it("le jour est dit en clair, et le poste s'il est connu", () => {
    const detail = (end: string, position: string | null = null) => only({ ...trial(end), position })!.detail;
    expect(detail(TODAY)).toBe("Léa Martin · le 08/12 (aujourd'hui)");
    expect(detail("2026-12-09", "Serveuse")).toBe("Léa Martin, Serveuse · le 09/12 (demain)");
    expect(detail("2026-12-10")).toBe("Léa Martin · le 10/12 (dans 2 j)");
  });
  it("essai repoussé : la fin d'origine d'abord, puis la fin repoussée", () => {
    const moved = (trialEndDate: string, days: number) =>
      only({ ...trial(trialEndDate), trialExtended: { end: "2026-12-12", days } })!;
    expect(moved("2026-12-10", 2)).toMatchObject({ date: "2026-12-10" });
    expect(moved("2026-12-10", 2).detail).toContain("par 2 jours d'absence");
    expect(moved(TODAY, 4).date).toBe(TODAY);
    expect(moved("2026-12-07", 5)).toMatchObject({
      date: "2026-12-12",
      detail: "Léa Martin · le 12/12 (dans 4 j) · 5 jours d'absence compris",
    });
    expect(moved("2026-12-07", 1).detail).toContain("1 jour d'absence compris");
  });
  it("rupture d'essai envoyée : elle remplace le rappel de fin d'essai", () => {
    expect(only({ ...trial("2026-12-10"), trialBrokenOn: "2026-12-05" })!.key).toBe("rupture-essai-e1");
  });
  it.each([
    ["cdd", "2026-12-07", null],
    ["cdd", "2026-12-08", "Fin de CDD"],
    ["cdd", "2027-01-07", "Fin de CDD"],
    ["cdd", "2027-01-08", null],
    ["saisonnier", "2026-12-20", "Fin de contrat"],
    ["apprentissage", "2026-12-20", "Fin de contrat"],
    ["professionnalisation", "2026-12-20", "Fin de contrat"],
    ["cdi", "2026-12-20", null],
    ["extra", "2026-12-20", null],
  ])("%s fini le %s : %s", (kind, endDate, title) => {
    expect(only({ contract: { ...cdi, kind, endDate } })?.title ?? null).toBe(title);
  });
  it("contrat à remettre : orange jusqu'au dernier jour, rouge ensuite", () => {
    const unsigned = (before: string) => level({ unsignedCdd: { startedOn: "2026-12-05", before } });
    expect([unsigned(TODAY), unsigned("2026-12-07")]).toEqual(["orange", "rouge"]);
  });
  it("DPAE : le jour de l'embauche, la personne est déjà en poste", () => {
    const detail = (dpaeHireDate: string | null) => only({ dpaeMissing: true, dpaeHireDate })!.detail;
    expect(detail(TODAY)).toContain("en poste depuis le 08/12");
    expect(detail("2026-12-09")).toBe("Léa Martin · à déclarer avant l'embauche du 09/12");
    expect(detail(null)).toBe("Léa Martin · à déclarer avant l'embauche");
  });
  it("accident : rouge quand le délai court encore", () => {
    const accident = (urgent: boolean) =>
      level({ accident: { from: "2026-12-07", urgent } as WatchEmployee["accident"] });
    expect([accident(true), accident(false)]).toEqual(["rouge", "orange"]);
  });
  it("forfait en jours : prévenu à 210 jours, dépassé au-delà de 218", () => {
    const days = (dayRateHalves: number) => level({ dayRateHalves });
    expect([419, 420, 436, 437].map(days)).toEqual([null, "bleu", "bleu", "orange"]);
    expect(only({ dayRateHalves: 437 })!.detail).toContain("218,5 jours travaillés");
  });
});

describe("données réservées", () => {
  it.each([
    ["2026-12-07", "rouge", "expiré le 07/12/2026"],
    ["2026-12-08", "rouge", "expire le 08/12/2026"],
    ["2027-01-07", "rouge", "expire le"],
    ["2027-01-08", "orange", "expire le"],
    ["2027-02-06", "orange", "expire le"],
  ])("titre de séjour au %s : %s", (workPermitExpiry, severity, words) => {
    const item = only({ workPermitExpiry })!;
    expect(item.severity).toBe(severity);
    expect(item.detail).toContain(words);
  });
  it("titre de séjour : rien au-delà de 60 jours", () => {
    expect(only({ workPermitExpiry: "2027-02-07" })).toBeNull();
  });
  it("prochaine visite : en retard dès le lendemain, annoncée 30 jours avant", () => {
    const visit = (medicalVisitNextDue: string) => only({ medicalVisitNextDue })?.key ?? null;
    expect(["2026-12-07", TODAY, "2027-01-07", "2027-01-08"].map(visit)).toEqual([
      "visites-retard",
      "visites",
      "visites",
      null,
    ]);
    expect(only({ medicalVisitNextDue: TODAY, contract: null })).toBeNull();
    expect(only({ medicalVisitNextDue: "2026-12-07", contract: null })).toBeNull();
  });
  it("aucune visite enregistrée : à convoquer, puis en retard après 90 jours", () => {
    const hired = (hiredOn: string) => only({ medicalVisitDate: null, hiredOn })?.key ?? null;
    // Embauche du 9 septembre : 90 jours plus tard, le 8 décembre.
    expect([hired("2026-09-09"), hired("2026-09-08")]).toEqual(["visites", "visites-retard"]);
  });
  it("étudiant étranger : prévenu à 860 h, dépassé au-delà de 964 h", () => {
    const hours = (minutes: number) => level({ studentYear: { since: "2026-01-01", minutes } });
    expect([51599, 51600, 57840, 57841].map(hours)).toEqual([null, "orange", "orange", "rouge"]);
  });
  it("visite de reprise : le jour du retour et le dernier jour", () => {
    const visit = (returnOn: string, before: string) => only({ returnVisit: { returnOn, before } })!;
    expect(visit("2026-12-09", "2026-12-17").detail).toContain("retour prévu le 09/12");
    expect(visit(TODAY, "2026-12-16").detail).toContain("de retour le 08/12");
    expect([visit("2026-12-01", TODAY).severity, visit("2026-11-29", "2026-12-07").severity]).toEqual([
      "orange",
      "rouge",
    ]);
  });
  it("mi-carrière : tue si une autre visite est déjà réclamée", () => {
    expect(only({ midCareer: true })).toMatchObject({ key: "mi-carriere", href: "/equipe/e1#sante", n: 1 });
    expect(only({ midCareer: true, medicalVisitNextDue: TODAY })!.key).toBe("visites");
    expect(only({ midCareer: true, medicalVisitNextDue: "2026-12-01" })!.key).toBe("visites-retard");
  });
});

describe("alertes regroupées", () => {
  it("une personne ouvre sa page, plusieurs ouvrent la liste du restaurant", () => {
    const href = (n: number, o: Partial<WatchEmployee>, today = TODAY) => watch(team(n, o), today).map((i) => i.href);
    expect([1, 2].flatMap((n) => href(n, { splitDays: 1 }, "2026-05-10"))).toEqual([
      "/equipe/conges/e1#fractionnement",
      "/equipe/conges?e=r1",
    ]);
    expect([1, 2].flatMap((n) => href(n, { longLeaveMissing: true }))).toEqual([
      "/equipe/conges/e1",
      "/equipe/conges?e=r1",
    ]);
    expect([1, 2].flatMap((n) => href(n, { holidayDueHalves: 2 }, "2026-06-10"))).toEqual([
      "/equipe/conges/e1#feries",
      "/equipe/conges?e=r1",
    ]);
    expect([1, 2].flatMap((n) => href(n, { cpToConfirm: true }))).toEqual([
      "/equipe/conges/e1#solde-bulletin",
      "/equipe/conges?e=r1",
    ]);
    expect([1, 2].flatMap((n) => href(n, { medicalVisitNextDue: TODAY }))).toEqual(["/equipe/e1#sante", "/equipe"]);
    expect([1, 2].flatMap((n) => href(n, { medicalVisitNextDue: "2026-12-01" }))).toEqual([
      "/equipe/e1#sante",
      "/equipe",
    ]);
    expect([1, 2].flatMap((n) => href(n, { pendingSignatures: 1 }))).toEqual([
      "/equipe/e1?onglet=documents",
      "/equipe",
    ]);
    expect(href(2, { midCareer: true })).toEqual(["/equipe"]);
  });
  it("six noms au plus, puis le nombre des autres", () => {
    const detail = (n: number) => watch(team(n, { pendingSignatures: 2 }))[0]!;
    expect(detail(6)).toMatchObject({ n: 12, detail: "12 documents en attente (P1, P2, P3, P4, P5, P6)" });
    expect(detail(7).detail).toBe("14 documents en attente (P1, P2, P3, P4, P5, P6 et 1 autre)");
    expect(detail(8).detail).toContain("P6 et 2 autres)");
  });
  it("mois où chaque rappel de congés est montré", () => {
    const months = (o: Partial<WatchEmployee>) =>
      Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).filter((m) => only(o, `2026-${m}-10`));
    expect(months({ splitDays: 1 })).toEqual(["05"]);
    expect(months({ holidayDueHalves: 2 })).toEqual(["01", "06"]);
    expect(only({ holidayDueHalves: 2 }, "2027-01-10")!.title).toBe("Jours fériés de 2026 à vérifier");
    const long = (today: string) => level({ longLeaveMissing: true }, today);
    expect([long("2026-09-30"), long("2026-10-01")]).toEqual(["bleu", "orange"]);
  });
  it("congés N-1 : pressants dans les 60 jours, rien sans solde", () => {
    const left = (cpPrevBalance: string, today = TODAY) => level({ cpPrevBalance }, today);
    // Du 1er avril au 31 mai : 60 jours.
    expect([left("0.5", "2026-03-31"), left("0.5", "2026-04-01")]).toEqual(["bleu", "orange"]);
    expect([left("0.00"), left("-1.00")]).toEqual([null, null]);
  });
  it("bande d'heures : à partir de 30 minutes, pressante dès le 15 décembre", () => {
    const bank = (bankYearEnd: number, today = TODAY) => level({ bankYearEnd }, today);
    expect([29, 30, -29, -30].map((m) => bank(m))).toEqual([null, "bleu", null, "bleu"]);
    expect([bank(60, "2026-12-14"), bank(60, "2026-12-15")]).toEqual(["bleu", "orange"]);
  });
  it("personne sans contrat en cours : aucun rappel de congés, de visite ou d'heures", () => {
    const o: Partial<WatchEmployee> = {
      contract: null,
      splitDays: 1,
      longLeaveMissing: true,
      cpToConfirm: true,
      midCareer: true,
      dayRateHalves: 500,
      studentYear: { since: "2026-01-01", minutes: 60000 },
      returnVisit: { returnOn: TODAY, before: TODAY },
      sickReturn: { to: "2026-05-01", informBy: "2026-06-02" },
      holidayDueHalves: 2,
    };
    expect(watch([emp(o)], "2026-05-10")).toEqual([]);
    expect(watch([emp(o)], "2026-06-10")).toEqual([]);
    expect(watch([emp({ contract: null, cpPrevBalance: "5.00" })])).toEqual([]);
  });
  it("le plus grave d'abord, puis la date la plus proche, sans date à la fin", () => {
    const item = (key: string, severity: WatchItem["severity"], date?: string) =>
      ({ key, severity, date }) as WatchItem;
    const sorted = sortWatchItems([
      item("a", "bleu", "2026-01-01"),
      item("b", "orange"),
      item("c", "orange", "2026-12-20"),
      item("d", "orange", "2026-12-10"),
      item("e", "rouge"),
    ]);
    expect(sorted.map((i) => i.key).join("")).toBe("edcba");
  });
});

it("heures signées aux limites de l'écriture", () => {
  const cases: [string, number | null][] = [
    ["0h59", 59],
    ["1h60", null],
    ["1,5", 90],
    ["1,05", 63],
    ["-0,25", -15],
    ["7h", 420],
    ["+ 2:05", 125],
    ["−3", -180],
    ["0", null],
    ["12345", null],
  ];
  expect(cases.map(([raw]) => [raw, parseSignedHours(raw)])).toEqual(cases);
});

it("mois de congés proposés : toujours au moins deux mois à venir", () => {
  expect(cpMonthChoices("2026-05-31")).toEqual(["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]);
  expect(cpMonthChoices("2026-04-10")).toHaveLength(6);
  expect(cpMonthChoices("2026-03-10")).toEqual(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]);
  expect(cpMonthChoices("2026-06-01")).toHaveLength(15);
});

describe("congés mois par mois", () => {
  const off = (date: string) => ({ date, kind: "conge_paye", part: "journee" });
  const row = (month: string, o: Partial<Parameters<typeof cpMonthRow>[0]> = {}) =>
    cpMonthRow({
      contracts: [{ kind: "cdi", startDate: "2026-06-01", endDate: null, weeklyHours: "35" }],
      absences: [],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-09-15",
      month,
      ...o,
    });
  // Embauche le 1er juin, vu le 15 septembre : 7,5 jours acquis fin août, 10 fin septembre, 30 le 31 mai.
  const absences = ["2026-08-31", "2026-09-01", "2026-09-15", "2026-09-16", "2026-09-30", "2026-10-01"].map(off);
  it("chaque congé tombe dans son mois, premier et dernier jour compris", () => {
    expect(row("2026-08", { absences })).toMatchObject({
      when: "past",
      acquired: "7.50",
      takenInMonth: "1.00",
      upcoming: null,
      total: "6.50",
      projectedPeriodEnd: "24.00",
      periodEnd: "2027-05-31",
    });
    expect(row("2026-09", { absences })).toMatchObject({
      when: "current",
      acquired: "10.00",
      takenInMonth: "4.00",
      upcoming: "2.00",
      upcomingMonths: ["sept."],
      total: "5.00",
      projectedPeriodEnd: "24.00",
    });
    expect(row("2026-10", { absences })).toMatchObject({
      when: "future",
      acquired: "12.50",
      takenInMonth: "1.00",
      upcoming: "3.00",
      upcomingMonths: ["sept.", "oct."],
      total: "6.50",
    });
  });
  it("après le 31 mai, les droits continuent : solde de l'année finie en N-1 et nouveaux droits en N (C02-321)", () => {
    // 30 acquis au 31 mai, 3 déjà pris, 3 posés, puis 2,5 par mois dès juin. Avant : 24 jusqu'à la fin de l'année.
    expect(row("2027-08", { absences })).toMatchObject({ balancePrev: "27.00", acquired: "7.50", upcoming: "3.00" });
    expect(row("2027-08", { absences }).total).toBe("31.50");
  });
  it("mai déjà fini : ses droits restent dans « Acquis N », le mois suivant les reporte (C02-322)", () => {
    const vu = { today: "2027-07-10", absences: [off("2027-04-05")] };
    expect(row("2027-05", vu)).toMatchObject({ when: "past", balancePrev: "0.00", acquired: "30.00", total: "29.00" });
    expect(row("2027-06", vu)).toMatchObject({ when: "past", balancePrev: "29.00", acquired: "2.50", total: "31.50" });
  });
  it("reprise du dernier jour du mois passé comptée, celle du lendemain non", () => {
    const adjustments = [
      { date: "2026-08-31", counter: "cp_n", amount: "1" },
      { date: "2026-09-01", counter: "cp_n", amount: "10" },
    ];
    expect(row("2026-08", { adjustments }).total).toBe("8.50");
  });
  it("droits plafonnés à 30 jours ; une reprise au-delà du plafond est gardée", () => {
    const adjustments = [{ date: "2026-09-01", counter: "cp_n", amount: "10" }];
    // Les 30 jours de l'année et les 10 repris : ce que le compteur du salarié affichera le 1er juin (C02-321).
    expect(row("2027-05", { adjustments })).toMatchObject({ acquired: "40.00", projectedPeriodEnd: "40.00" });
    const big = [{ date: "2026-09-01", counter: "cp_n", amount: "25" }];
    expect(row("2027-05", { adjustments: big })).toMatchObject({ acquired: "55.00", projectedPeriodEnd: "55.00" });
  });
});

it("absentéisme : sans jour sous contrat, pas de taux", () => {
  expect([absenteeismRate(1, 1), absenteeismRate(1, 0), absenteeismRate(1, -1)]).toEqual(["50,0 %", null, null]);
});
