import { describe, expect, it } from "vitest";
import { fromWatchItem } from "@/lib/home/todo";
import {
  absenteeismRate,
  cpMonthChoices,
  cpMonthRow,
  parseSignedHours,
  watchItems,
  type WatchEmployee,
} from "@/lib/team/rh";

// Sous-menu RH (v0.295) : règles pures. Données fictives.
describe("heures saisies (corriger / reporter la bande d'heures)", () => {
  it("lit +17, -6, 1h30, -0,5, 2:15 ; refuse le vide, 0 et l'illisible", () => {
    expect(parseSignedHours("+17")).toBe(1020);
    expect(parseSignedHours("-6")).toBe(-360);
    expect(parseSignedHours("1h30")).toBe(90);
    expect(parseSignedHours("−1h30")).toBe(-90);
    expect(parseSignedHours("-0,5")).toBe(-30);
    expect(parseSignedHours("2:15")).toBe(135);
    expect(parseSignedHours("17 h")).toBe(1020);
    for (const bad of ["", "0", "abc", "1h75", "+-3"]) expect(parseSignedHours(bad), bad).toBeNull();
  });
});

const cdi = [{ kind: "cdi", startDate: "2025-06-01", endDate: null, weeklyHours: "39" }];
describe("congés payés mois par mois", () => {
  it("mois en cours : acquis projeté à la fin du mois, CP posés à venir retirés du solde", () => {
    const r = cpMonthRow({
      contracts: cdi,
      absences: [
        { date: "2027-01-12", kind: "conge_paye", part: "journee" },
        { date: "2027-01-13", kind: "conge_paye", part: "journee" },
      ],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-12-08",
      month: "2026-12",
    });
    expect(r.when).toBe("current");
    // Juin → novembre crédités (6 × 2,5 = 15) + décembre projeté = 17,5.
    expect(r.acquired).toBe("17.50");
    expect(r.upcoming).toBe("0.00");
    const jan = cpMonthRow({
      contracts: cdi,
      absences: [
        { date: "2027-01-12", kind: "conge_paye", part: "journee" },
        { date: "2027-01-13", kind: "conge_paye", part: "journee" },
      ],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-12-08",
      month: "2027-01",
    });
    expect(jan.when).toBe("future");
    expect(jan.acquired).toBe("20.00");
    expect(jan.upcoming).toBe("2.00");
    expect(jan.upcomingMonths).toEqual(["janv."]);
    expect(jan.takenInMonth).toBe("2.00");
    // Solde au 31/01 = N-1 (30 de la période close, arrondie) + 20 − 2.
    expect(jan.total).toBe("48.00");
    // Projeté au 31/05 : 30 acquis sur la période, − 2 posés.
    expect(jan.projectedPeriodEnd).toBe("58.00");
  });

  it("C02-148 : le mois projeté est celui qu'on lira une fois le mois fini, quels que soient contrat et absences", () => {
    // Tirages reproductibles : début et fin de contrat au hasard, absences qui retirent des droits.
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const day = (month: string, n: number) => `${month}-${String(1 + (n % 28)).padStart(2, "0")}`;
    for (let i = 0; i < 300; i++) {
      const contracts = [
        {
          kind: "cdi",
          startDate: day(["2026-07", "2026-10", "2026-12"][pick(3)]!, pick(28)),
          endDate: pick(2) ? day("2026-12", pick(28)) : null,
          weeklyHours: "39",
        },
      ];
      const absences = Array.from({ length: pick(6) }, () => ({
        date: day("2026-12", pick(28)),
        kind: ["maladie", "sans_solde", "conge_paye", "accident_travail"][pick(4)]!,
        part: pick(3) ? "journee" : "matin",
      })).filter((a, k, l) => l.findIndex((x) => x.date === a.date) === k);
      const common = { contracts, absences, adjustments: [], unit: "ouvrables" as const, month: "2026-12" };
      if (contracts[0]!.startDate > "2026-12-10") continue;
      const before = cpMonthRow({ ...common, today: "2026-12-10" });
      const after = cpMonthRow({ ...common, today: "2027-01-05" });
      const gap = Math.abs(Number(before.acquired) - Number(after.acquired));
      expect(gap, JSON.stringify({ contracts, absences, before, after })).toBeLessThanOrEqual(0.011);
    }
  });
  it("mois passé : solde à la fin du mois, CP pris dans le mois", () => {
    const r = cpMonthRow({
      contracts: cdi,
      absences: [
        { date: "2026-10-05", kind: "conge_paye", part: "journee" },
        { date: "2026-10-06", kind: "conge_paye", part: "apres_midi" },
      ],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-12-08",
      month: "2026-10",
    });
    expect(r.when).toBe("past");
    expect(r.acquired).toBe("12.50");
    expect(r.takenInMonth).toBe("1.50");
    expect(r.upcoming).toBeNull();
  });

  it("propose 3 mois passés, le mois en cours et les mois jusqu'au 31/05", () => {
    const m = cpMonthChoices("2026-12-08");
    expect(m[0]).toBe("2026-09");
    expect(m).toContain("2026-12");
    expect(m.at(-1)).toBe("2027-05");
  });
});

const emp = (o: Partial<WatchEmployee>): WatchEmployee => ({
  id: "e1",
  name: "Léa Martin",
  position: "Serveuse",
  contract: { kind: "cdi", startDate: "2026-10-12", endDate: null, trialEndDate: null },
  hiredOn: "2026-10-12",
  dpaeMissing: false,
  workPermitExpiry: null,
  medicalVisitDate: "2026-10-20",
  medicalVisitNextDue: null,
  pendingSignatures: 0,
  cpPrevBalance: "0.00",
  bankYearEnd: null,
  ...o,
});

describe("À surveiller", () => {
  it("DPAE oubliée : déjà en poste ou embauche à venir, la phrase le dit (chantier 08, tour 29)", () => {
    const detail = (dpaeHireDate: string | null) =>
      watchItems([emp({ dpaeMissing: true, dpaeHireDate })], "2026-12-08", {
        sensitive: false,
        yearEndBank: false,
      }).find((i) => i.key === "dpae-e1")!.detail;
    expect(detail("2026-11-08")).toContain("en poste depuis le 08/11 · à déclarer, ou à noter si c'est déjà fait");
    expect(detail("2026-12-08")).toContain("en poste depuis le 08/12");
    expect(detail("2026-12-20")).toContain("à déclarer avant l'embauche du 20/12");
    expect(detail(null)).toContain("à déclarer avant l'embauche");
  });

  it("sur l'accueil, qui et pour quand tiennent avant la coupure au téléphone (C08-246)", () => {
    const say = (o: Partial<WatchEmployee>, today = "2026-12-08") =>
      Object.fromEntries(
        watchItems([emp({ position: null, ...o })], today, { sensitive: true, yearEndBank: true }).map((i) => [
          i.key.split("-")[0],
          fromWatchItem(i).detail,
        ]),
      );
    expect(say({ unsignedCdd: { startedOn: "2026-12-01", before: "2026-12-03" } }).contrat_remis).toBe(
      "Léa Martin · au plus tard le 03/12",
    );
    expect(say({ permitCheck: { startsOn: "2026-12-20", before: "2026-12-16" } }).titre_prefecture).toBe(
      "Léa Martin · demande à envoyer au plus tard le 16/12",
    );
    expect(say({ returnVisit: { returnOn: "2026-12-07", before: "2026-12-15" } }).visite_reprise).toBe(
      "Léa Martin · avant le 15/12",
    );
    expect(say({ trialBrokenOn: "2026-12-05" }).rupture).toBe(
      "Léa Martin · lettre envoyée le 05/12, contrat toujours ouvert",
    );
    expect(say({ sickReturn: { to: "2026-12-01", informBy: "2026-12-31" } }).retour).toBe(
      "avant le 31/12 · Reprise après un arrêt fini le 01/12",
    );
    expect(say({ medicalVisitNextDue: "2026-11-01" }).visites).toBe("1 salarié sans visite à jour (Léa Martin)");
    expect(say({ cpToConfirm: true }).cp).toBe("1 salarié avec plus d'une année de reliquat (Léa Martin)");
    expect(say({ splitDays: 2 }, "2027-05-08").fractionnement).toBe("1 salarié (Léa Martin)");
    expect(say({ holidayDueHalves: 2 }, "2027-01-08").feries).toBe("1 salarié (Léa Martin)");
  });

  it("fin d'essai, titre de séjour, fin de CDD, entretien, CP N-1, bande ≠ 0, rangés par urgence", () => {
    const items = watchItems(
      [
        emp({ contract: { kind: "cdi", startDate: "2026-10-12", endDate: null, trialEndDate: "2026-12-12" } }),
        emp({ id: "e2", name: "Karim B.", workPermitExpiry: "2027-01-02", cpPrevBalance: "8.00", bankYearEnd: -360 }),
        emp({
          id: "e3",
          name: "Tom Fictif",
          contract: { kind: "cdd", startDate: "2026-11-01", endDate: "2026-12-31", trialEndDate: null },
          cpPrevBalance: "13.00",
          bankYearEnd: 1020,
        }),
        emp({ id: "e4", name: "Inès R.", hiredOn: "2025-01-03" }),
      ],
      "2026-12-08",
      { sensitive: true, yearEndBank: true, establishmentId: "r2" },
    );
    const keys = items.map((i) => i.key);
    expect(keys.slice(0, 2)).toEqual(["essai-e1", "sejour-e2"]);
    expect(keys).toContain("cdd-e3");
    // Entretien professionnel retiré du suivi (Jonas, 15/12/2026).
    expect(keys.some((k) => k.startsWith("entretien-"))).toBe(false);
    expect(items.find((i) => i.key === "essai-e1")!.detail).toContain("dans 4 j");
    expect(items.find((i) => i.key === "cp-n1")!.detail).toBe("2 salariés · 21 j au total");
    expect(items.find((i) => i.key === "bande")!.detail).toContain("2 salariés");
    // Congés et bande d'heures s'ouvrent sur le restaurant de l'alerte, pas sur le premier du compte (C08-176).
    const at = (key: string) => items.find((i) => i.key === key)!.href;
    // C08-262 : le 8 décembre, le 31/05 est loin et le 31/12 pas encore pressant.
    const level = (key: string) => items.find((i) => i.key === key)!.severity;
    expect([level("cp-n1"), level("bande")]).toEqual(["bleu", "bleu"]);
    expect([at("cp-n1"), at("bande")]).toEqual(["/rh/conges?e=r2", "/rh/bande-heures?e=r2"]);
  });

  it("sans accès sensible : ni titre de séjour ni visite médicale ; bande seulement en fin d'année", () => {
    const list = [
      emp({
        workPermitExpiry: "2026-12-20",
        medicalVisitDate: null,
        medicalVisitNextDue: "2026-12-15",
        bankYearEnd: 600,
      }),
    ];
    const douteux = watchItems(
      [emp({ id: "e9", name: "Ali C.", cpPrevBalance: "144.00", cpToConfirm: true })],
      "2026-06-08",
      {
        sensitive: false,
        yearEndBank: false,
      },
    );
    expect(douteux.map((i) => [i.key, i.href])).toEqual([["cp-a-confirmer", "/equipe/conges/e9#solde-bulletin"]]);
    const keys = watchItems(list, "2026-06-08", { sensitive: false, yearEndBank: false }).map((i) => i.key);
    expect(keys).not.toContain("sejour-e1");
    expect(keys).not.toContain("visites");
    expect(keys).not.toContain("bande");
    expect(watchItems(list, "2026-12-08", { sensitive: true, yearEndBank: true }).map((i) => i.key)).toEqual(
      expect.arrayContaining(["sejour-e1", "visites", "bande"]),
    );
  });
});

describe("absentéisme", () => {
  it("demi-journées d'arrêt / jours sous contrat, en % à une décimale ; donnée manquante sans base", () => {
    expect(absenteeismRate(5, 80)).toBe("3,1 %");
    expect(absenteeismRate(0, 30)).toBe("0,0 %");
    expect(absenteeismRate(3, 0)).toBeNull();
  });
});

describe("audit RH 21/12 · visite médicale (RH-01)", () => {
  const opts = { sensitive: true, yearEndBank: false };
  it("sans visite enregistrée : à convoquer pendant 3 mois, puis en retard (rouge) au lieu de disparaître", () => {
    const e = (hiredOn: string) => emp({ hiredOn, medicalVisitDate: null, medicalVisitNextDue: null });
    const early = watchItems([e("2026-11-01")], "2026-12-21", opts);
    expect(early.find((i) => i.key === "visites")).toBeTruthy();
    expect(early.find((i) => i.key === "visites-retard")).toBeUndefined();
    const late = watchItems([e("2026-06-04")], "2026-12-21", opts);
    expect(late.find((i) => i.key === "visites")).toBeUndefined();
    expect(late.find((i) => i.key === "visites-retard")).toMatchObject({ severity: "rouge" });
  });
  it("première visite : avant l'embauche pour un mineur, 2 mois pour un apprenti, 3 mois sinon (C02-150)", () => {
    const key = (hiredOn: string, kind: string, birthDate: string | null) =>
      watchItems(
        [
          emp({
            hiredOn,
            birthDate,
            medicalVisitDate: null,
            medicalVisitNextDue: null,
            contract: { kind, startDate: hiredOn, endDate: null, trialEndDate: null },
          }),
        ],
        "2026-12-21",
        opts,
      ).find((i) => i.key.startsWith("visites"))?.key;
    expect(key("2026-10-21", "apprentissage", "2005-01-01")).toBe("visites");
    expect(key("2026-10-20", "apprentissage", "2005-01-01")).toBe("visites-retard");
    expect(key("2026-10-20", "cdi", "2005-01-01")).toBe("visites");
    expect(key("2026-10-20", "cdi", null)).toBe("visites");
    // 17 ans au premier jour : en retard dès l'arrivée, même s'il a 18 ans depuis.
    expect(key("2026-12-21", "cdd", "2009-06-01")).toBe("visites-retard");
    expect(key("2026-10-20", "cdd", "2008-11-01")).toBe("visites-retard");
  });
  it("prochaine visite dépassée : en retard ; visite faite : rien", () => {
    const past = watchItems(
      [emp({ medicalVisitDate: "2021-01-01", medicalVisitNextDue: "2026-12-01" })],
      "2026-12-21",
      opts,
    );
    expect(past.find((i) => i.key === "visites-retard")).toBeTruthy();
    const ok = watchItems(
      [emp({ hiredOn: "2020-01-01", medicalVisitDate: "2025-01-01", medicalVisitNextDue: null })],
      "2026-12-21",
      opts,
    );
    expect(ok.some((i) => i.key.startsWith("visites"))).toBe(false);
  });
});
