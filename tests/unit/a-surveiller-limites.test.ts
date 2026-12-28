/** « À surveiller » : chaque alerte commence, et devient rouge, exactement le bon jour (C12-319). */
import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/team/planning";
import { DAY_RATE_WARN, DAY_RATE_YEAR } from "@/lib/team/day-rate";
import { STUDENT_WARN_HOURS, STUDENT_YEAR_HOURS } from "@/lib/team/student-hours";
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

const JOUR = "2026-12-08";
const dans = (n: number) => addDays(JOUR, n);
const CONTRAT = { kind: "cdi", startDate: "2020-01-01", endDate: null, trialEndDate: null };
const salarie = (o: Partial<WatchEmployee>): WatchEmployee => ({
  id: "e1",
  name: "Salarié Fictif",
  position: null,
  contract: CONTRAT,
  hiredOn: "2020-01-01",
  dpaeMissing: false,
  workPermitExpiry: null,
  medicalVisitDate: "2026-01-01",
  medicalVisitNextDue: null,
  pendingSignatures: 0,
  cpPrevBalance: null,
  bankYearEnd: null,
  ...o,
});
/** Gravité de la seule alerte affichée, null si rien ne s'affiche. */
const alerte = (o: Partial<WatchEmployee>, today = JOUR) => {
  const l = watchItems([salarie(o)], today, { sensitive: true, yearEndBank: true });
  expect(l.length).toBeLessThan(2);
  return l[0]?.severity ?? null;
};

describe("alertes à échéance", () => {
  it("fin d'essai : 15 jours avant, rouge à 7, jusqu'au jour même", () => {
    const essai = (n: number) => alerte({ contract: { ...CONTRAT, trialEndDate: dans(n) } });
    expect([16, 15, 8, 7, 0, -1].map(essai)).toEqual([null, "orange", "orange", "rouge", "rouge", null]);
  });
  it("titre de séjour : 60 jours avant, rouge à 30, et toujours une fois expiré", () => {
    const titre = (n: number) => alerte({ workPermitExpiry: dans(n) });
    expect([61, 60, 31, 30, -40].map(titre)).toEqual([null, "orange", "orange", "rouge", "rouge"]);
    const mots = (n: number) =>
      watchItems([salarie({ workPermitExpiry: dans(n) })], JOUR, { sensitive: true, yearEndBank: false })[0]!.detail;
    expect(mots(0)).toContain("expire le 08/12/2026");
    expect(mots(-1)).toContain("expiré le 07/12/2026");
  });
  it("titre de séjour et visites : jamais montrés sans le droit sur les données réservées", () => {
    const e = salarie({ workPermitExpiry: dans(1), workPermitPending: true, medicalVisitNextDue: dans(-1) });
    expect(watchItems([e], JOUR, { sensitive: false, yearEndBank: true })).toEqual([]);
  });
  it("fin de contrat : chaque contrat à durée déterminée, 30 jours avant ; jamais un CDI", () => {
    const fin = (kind: string, n: number) => alerte({ contract: { ...CONTRAT, kind, endDate: dans(n) } });
    for (const kind of ["cdd", "saisonnier", "apprentissage", "professionnalisation"])
      expect([31, 30, 0, -1].map((n) => fin(kind, n))).toEqual([null, "orange", "orange", null]);
    expect(fin("cdi", 10)).toBeNull();
  });
  it("visite médicale : à convoquer 30 jours avant, en retard le lendemain de la date", () => {
    const visite = (n: number) => alerte({ medicalVisitNextDue: dans(n) });
    expect([31, 30, 0, -1].map(visite)).toEqual([null, "orange", "orange", "rouge"]);
  });
  it("visite de reprise et contrat à remettre : rouge le lendemain de la date limite", () => {
    for (const n of [0, -1]) {
      const attendu = n < 0 ? "rouge" : "orange";
      expect(alerte({ returnVisit: { returnOn: dans(-8), before: dans(n) } })).toBe(attendu);
      expect(alerte({ unsignedCdd: { startedOn: dans(-3), before: dans(n) } })).toBe(attendu);
    }
  });
});

describe("alertes à seuil", () => {
  it("forfait jours : prévenu à 210 jours, dépassé après 218", () => {
    const forfait = (demis: number) => alerte({ dayRateHalves: demis });
    expect([DAY_RATE_WARN * 2 - 1, DAY_RATE_WARN * 2, DAY_RATE_YEAR * 2, DAY_RATE_YEAR * 2 + 1].map(forfait)).toEqual([
      null,
      "bleu",
      "bleu",
      "orange",
    ]);
  });
  it("étudiant étranger : prévenu à 860 heures, dépassé après 964", () => {
    const heures = (minutes: number) => alerte({ studentYear: { since: "2026-09-01", minutes } });
    expect(
      [STUDENT_WARN_HOURS * 60 - 1, STUDENT_WARN_HOURS * 60, STUDENT_YEAR_HOURS * 60, STUDENT_YEAR_HOURS * 60 + 1].map(
        heures,
      ),
    ).toEqual([null, "orange", "orange", "rouge"]);
  });
  it("bande d'heures au 31/12 : à partir de 30 minutes, en plus ou en moins, pressant dès le 15 décembre", () => {
    expect([29, 30, -30, -29].map((n) => alerte({ bankYearEnd: n }))).toEqual([null, "bleu", "bleu", null]);
    expect(alerte({ bankYearEnd: 30 }, "2026-12-14")).toBe("bleu");
    expect(alerte({ bankYearEnd: 30 }, "2026-12-15")).toBe("orange");
  });
  it("congés de l'an dernier : pressants à 60 jours du 31 mai, rien à zéro", () => {
    expect(alerte({ cpPrevBalance: "0.00" })).toBeNull();
    expect(alerte({ cpPrevBalance: "0.50" }, "2027-03-31")).toBe("bleu");
    expect(alerte({ cpPrevBalance: "0.50" }, "2027-04-01")).toBe("orange");
  });
  it("alertes de saison : fractionnement en mai, fériés en janvier et juin, congé principal pressant en octobre", () => {
    const mois = (o: Partial<WatchEmployee>) =>
      Array.from({ length: 12 }, (_, i) => `${i + 1}`.padStart(2, "0")).filter((m) => alerte(o, `2027-${m}-10`));
    expect(mois({ splitDays: 1 })).toEqual(["05"]);
    expect(mois({ holidayDueHalves: 1 })).toEqual(["01", "06"]);
    expect(alerte({ longLeaveMissing: true }, "2027-09-30")).toBe("bleu");
    expect(alerte({ longLeaveMissing: true }, "2027-10-01")).toBe("orange");
  });
  it("documents à signer : tous comptés, lien vers la fiche quand une seule personne est concernée", () => {
    const signer = (...n: number[]) =>
      watchItems(
        n.map((pendingSignatures, i) => salarie({ id: `e${i}`, name: `N${i}`, pendingSignatures })),
        JOUR,
        { sensitive: false, yearEndBank: false },
      )[0];
    expect(signer(0)).toBeUndefined();
    expect(signer(1)).toMatchObject({ n: 1, href: "/equipe/e0?onglet=documents" });
    expect(signer(1, 2)).toMatchObject({ n: 3, href: "/equipe" });
  });
  it("une seule personne : le lien ouvre sa fiche de congés, plusieurs : la liste du restaurant", () => {
    const lien = (o: Partial<WatchEmployee>, today: string, n: number) =>
      watchItems(
        Array.from({ length: n }, (_, i) => salarie({ id: `e${i}`, ...o })),
        today,
        { sensitive: false, yearEndBank: false, establishmentId: "r1" },
      )[0]!.href;
    const cas: [Partial<WatchEmployee>, string][] = [
      [{ splitDays: 1 }, "2027-05-10"],
      [{ holidayDueHalves: 1 }, "2027-01-10"],
      [{ longLeaveMissing: true }, "2027-09-10"],
      [{ cpToConfirm: true }, JOUR],
    ];
    for (const [o, today] of cas) {
      expect(lien(o, today, 1)).toContain("/equipe/conges/e0");
      expect(lien(o, today, 2)).toBe("/equipe/conges?e=r1");
    }
  });
  it("plus de six noms : les autres sont comptés", () => {
    const equipe = (n: number) =>
      watchItems(
        Array.from({ length: n }, (_, i) => salarie({ id: `e${i}`, name: `N${i}`, medicalVisitNextDue: dans(-1) })),
        JOUR,
        { sensitive: true, yearEndBank: false },
      )[0]!.detail;
    expect(equipe(6)).toContain("(N0, N1, N2, N3, N4, N5)");
    expect(equipe(7)).toContain("N5 et 1 autre)");
    expect(equipe(8)).toContain("N5 et 2 autres)");
  });
});

describe("congés payés du mois", () => {
  const mois = (month: string, jours: string[], today = JOUR) =>
    cpMonthRow({
      contracts: [{ kind: "cdi", startDate: "2025-06-01", endDate: null, weeklyHours: "39" }],
      absences: jours.map((date) => ({ date, kind: "conge_paye", part: "journee" as const })),
      adjustments: [],
      unit: "ouvrables",
      today,
      month,
    });
  it("premier et dernier jour du mois compris, veille et lendemain non", () => {
    for (const today of [JOUR, "2027-01-05"]) {
      expect(mois("2026-12", ["2026-12-01", "2026-12-31"], today).takenInMonth).toBe("2.00");
      expect(mois("2026-12", ["2026-11-30", "2027-01-02"], today).takenInMonth).toBe("0.00");
    }
  });
  it("à venir : à partir de demain ; le solde prévu au 31 mai baisse d'autant, une seule fois", () => {
    expect(mois("2026-12", [JOUR]).upcoming).toBe("0.00");
    expect(mois("2026-12", ["2026-12-09"]).upcoming).toBe("1.00");
    const sans = Number(mois("2026-12", []).projectedPeriodEnd);
    expect(sans - Number(mois("2026-12", ["2026-12-09"]).projectedPeriodEnd)).toBe(1);
    expect(sans - Number(mois("2026-12", ["2026-12-01"]).projectedPeriodEnd)).toBe(1);
    expect(sans - Number(mois("2026-12", ["2027-05-31"]).projectedPeriodEnd)).toBe(1);
    expect(sans - Number(mois("2026-12", ["2027-06-01"]).projectedPeriodEnd)).toBe(0);
  });
  it("mois proposés : trois passés, au moins deux à venir, jusqu'à fin mai", () => {
    expect(cpMonthChoices("2027-05-10")).toEqual(["2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07"]);
    expect(cpMonthChoices("2027-02-10").at(-1)).toBe("2027-05");
    expect(cpMonthChoices("2027-02-10")).toHaveLength(7);
  });
});

describe("règles communes", () => {
  it("rouge d'abord, puis la date la plus proche, sans date à la fin", () => {
    const l = [
      { key: "a", severity: "bleu" },
      { key: "b", severity: "orange" },
      { key: "c", severity: "orange", date: "2026-12-20" },
      { key: "d", severity: "orange", date: "2026-12-10" },
      { key: "e", severity: "rouge", date: "2027-01-01" },
    ] as WatchItem[];
    expect(sortWatchItems(l).map((x) => x.key)).toEqual(["e", "d", "c", "b", "a"]);
  });
  it("heures signées : 59 minutes au plus, virgule en centièmes", () => {
    expect(parseSignedHours("1h59")).toBe(119);
    expect(parseSignedHours("1h60")).toBeNull();
    expect(parseSignedHours("-0,5")).toBe(-30);
    expect(parseSignedHours("+1,25")).toBe(75);
    expect(parseSignedHours("0h00")).toBeNull();
  });
  it("absentéisme : demi-journées sur les jours de contrat ; sans base, rien d'inventé", () => {
    expect(absenteeismRate(1, 20)).toBe("2,5 %");
    expect(absenteeismRate(0, 20)).toBe("0,0 %");
    expect(absenteeismRate(1, 0)).toBeNull();
  });
});
