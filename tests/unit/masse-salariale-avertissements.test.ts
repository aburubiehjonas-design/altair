/** Masse salariale estimée : phrases, fiabilité et montants attendus écrits à la main. Données fictives (tour 161). */
import { describe, expect, it } from "vitest";
import {
  computePayrollEstimate,
  type ChargeRateVersion,
  type ExpenseForDedup,
  type PayrollDayInput,
} from "@/lib/finance";
import {
  CHARGE_RATE_SOURCE,
  COEFFICIENT_MISSING,
  PAYROLL_ESTIMATE_DISCLAIMER,
  PAYROLL_NOT_DISCLOSED,
  PAYROLL_NOT_INCLUDED,
  PAYROLL_SOURCES,
} from "@/lib/finance/payroll-cost-commun";

const E = "est-a";
const jour = (date: string, minutes: number, over: Partial<PayrollDayInput> = {}): PayrollDayInput => ({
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
const taux = (effectiveFrom: string, employerChargePct: string | null, sourceNote: string | null = null) =>
  ({ establishmentId: E, effectiveFrom, employerChargePct, sourceNote }) satisfies ChargeRateVersion;
const estimer = (
  days: PayrollDayInput[],
  versions: ChargeRateVersion[],
  extra: Partial<Parameters<typeof computePayrollEstimate>[0]> = {},
) =>
  computePayrollEstimate({
    period: { from: "2026-11-01", to: "2026-11-30" },
    establishmentIds: [E],
    days,
    versions,
    payrollCharges: [],
    notes: [],
    withDetail: false,
    isDemo: false,
    now: "2026-11-29T12:00:00.000Z",
    paidLeavePct: "0",
    ...extra,
  });
const prime = (date: string, amountGross: string, kind: "prime" | "repas" = "prime") => ({
  establishmentId: E,
  employeeId: "eva",
  date,
  amountGross,
  kind,
});
const charge = (periodStart: string, periodEnd: string): ExpenseForDedup => ({
  id: "c1",
  establishmentId: E,
  category: "payroll",
  periodStart,
  periodEnd,
  amountHt: "500.00",
  status: "real_unvalidated",
  supplier: null,
  decision: null,
  label: "Paie novembre",
});

describe("tout ce qui est compté, ignoré ou manquant est dit, dans l'ordre", () => {
  it("heures en brouillon, ailleurs, à valider, sans taux, planning, salaire converti, prime, repas, congés, coefficient", () => {
    const p = estimer(
      [
        jour("2026-11-02", 420, { employeeId: "max", method: "planning", rateMethod: "monthly_converted" }),
        jour("2026-11-03", 450, { employeeId: "dir", rate: null, rateMethod: null }),
        jour("2026-11-04", 480, { employeeId: "sta", rate: null, rateMethod: null }),
      ],
      [taux("2026-01-01", "42.5", "Taux du cabinet (fictif)")],
      {
        paidLeavePct: "10",
        notes: [{ establishmentId: E, draftMinutes: 90, pendingClock: 1, supersededMinutes: 45, unvaluedMeals: 1 }],
        bonuses: [prime("2026-11-02", "100.00"), prime("2026-11-02", "9.00", "repas")],
      },
    );
    const b = p.byEstablishment[0]!;
    // Brut : 7 h × 12 = 84, + 100 de prime = 184, + 10 % = 202,40. Chargé : × 1,425 = 288,42, + 9 × 42,5 % = 292,245.
    expect(b.grossHt).toMatchObject({ value: "202.40", status: "estimated", reliability: "low", unit: "EUR" });
    expect(b.loadedHt).toMatchObject({ value: "292.25", status: "estimated", reliability: "low", unit: "EUR" });
    // Le plus grand manque d'abord.
    expect(b.missingRate).toEqual([
      { employeeId: "sta", minutes: 480 },
      { employeeId: "dir", minutes: 450 },
    ]);
    const heures = [
      "1 h 30 planifiées dans une semaine non publiée, non comptées.",
      "0 h 45 planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement le même jour.",
      "1 pointage à valider ignoré : à valider dans la pointeuse.",
      "15 h 30 sans taux horaire (2 salariés : contrat sans taux ni salaire mensuel, dirigeant, stagiaire ou aucun contrat ce jour-là) : Donnée manquante pour ces heures, masse salariale sous-estimée.",
      "7 h reprises du planning publié (ni validées, ni pointées).",
      "7 h valorisées au salaire mensuel converti à la durée hebdomadaire du contrat (salaire ÷ (heures × 52 ÷ 12)).",
      "Primes saisies comprises : 100,00 € brut.",
      "Repas validés (avantage en nature, 9,00 €) : seules les cotisations patronales sur l'avantage sont comptées (3,83 €), la nourriture étant déjà dans le coût des marchandises.",
      "1 repas validé non valorisé : renseignez la valeur du repas dans les paramètres de masse salariale.",
      "Provision de congés payés comprise : 18,40 € brut (10 % de la rémunération, règle du dixième).",
      PAYROLL_NOT_INCLUDED,
    ];
    expect(b.warnings).toEqual([
      ...heures,
      "Coefficient de charges patronales : 42,5 % (à valider par l'expert-comptable — Taux du cabinet (fictif)).",
    ]);
    expect(b.grossHt.warnings).toEqual([...heures, PAYROLL_ESTIMATE_DISCLAIMER]);
    expect(b.coefficient).toMatchObject({
      value: "42.50",
      unit: "percent",
      status: "estimated",
      reliability: "low",
      sources: [CHARGE_RATE_SOURCE],
      evidence: ["parametre-masse-salariale:est-a:2026-01-01"],
      warnings: ["À valider par l'expert-comptable — Taux du cabinet (fictif)."],
    });
    expect(b.loadedHt.sources).toEqual([...PAYROLL_SOURCES, CHARGE_RATE_SOURCE]);
  });

  it("rien à signaler : seulement ce que l'estimation comprend et le coefficient", () => {
    const b = estimer([jour("2026-11-02", 420)], [taux("2026-01-01", "42")]).byEstablishment[0]!;
    expect(b.warnings).toEqual([
      PAYROLL_NOT_INCLUDED,
      "Coefficient de charges patronales : 42 % (à valider par l'expert-comptable).",
    ]);
    expect([b.grossHt.reliability, b.loadedHt.reliability]).toEqual(["high", "high"]);
  });

  it("majorations : chaque tranche nommée, montant dit seulement s'il existe", () => {
    const semaine = (n: number, minutes: number, over: Partial<PayrollDayInput>) =>
      estimer(
        Array.from({ length: n }, (_, i) => jour(`2026-11-0${2 + i}`, minutes, over)),
        [taux("2026-01-01", "0")],
      ).byEstablishment[0]!;
    // 24 h au contrat, 28 h faites : 2 h 24 à 10 % et 1 h 36 à 25 % = 38,4 minutes payées, à 12 € = 7,68 €.
    const partiel = semaine(4, 420, { contractWeeklyMinutes: 24 * 60 });
    expect(partiel.warnings[0]).toBe(
      "Heures au-delà de 35 h ou complémentaires : 4 h complémentaires ; majorations valorisées (7,68 € brut).",
    );
    expect(partiel.grossHt).toMatchObject({ value: "343.68", reliability: "medium" });
    // 44 h : 4 h à 10 %, 4 h à 20 %, 1 h à 50 % = 1 h 42 payée, à 12 € = 20,40 €.
    expect(semaine(5, 528, {}).warnings[0]).toBe(
      "Heures au-delà de 35 h ou complémentaires : 4 h à +10 %, 4 h à +20 %, 1 h à +50 % ; majorations valorisées (20,40 € brut).",
    );
    expect(semaine(5, 528, { rate: null, rateMethod: null }).warnings[1]).toBe(
      "Heures au-delà de 35 h ou complémentaires : 4 h à +10 %, 4 h à +20 %, 1 h à +50 % ; majorations valorisées.",
    );
  });
});

describe("montants manquants, remplacés ou masqués", () => {
  it("aucune heure chiffrée : « Donnée manquante » et la raison, jamais zéro", () => {
    const b = estimer([jour("2026-11-02", 60, { rate: null, rateMethod: null })], [taux("2026-01-01", "42")])
      .byEstablishment[0]!;
    expect(b.grossHt).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(b.loadedHt).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(b.grossHt.warnings[0]).toBe("Aucune heure de travail avec un salaire horaire sur la période.");
    expect(b.grossHt.warnings).toHaveLength(2);
    expect(b.grossHt.warnings[1]).toContain("1 h sans taux horaire (1 salarié :");
    expect(b.loadedHt.warnings).toEqual(b.grossHt.warnings);
    expect(b.injected).toBe(false);
  });

  it("toute la période remplacée par une charge saisie : dit autrement qu'une absence d'heures", () => {
    const b = estimer([jour("2026-11-02", 60)], [taux("2026-01-01", "42")], {
      payrollCharges: [charge("2026-11-02", "2026-11-02")],
    }).byEstablishment[0]!;
    expect(b.grossHt.warnings).toEqual([
      "Masse salariale estimée entièrement remplacée par des charges « salaires et cotisations » saisies sur la période.",
    ]);
    expect(b.warnings[0]).toBe("1 jour remplacé par une charge « salaires et cotisations » saisie.");
  });

  it("heures ou prime d'avant le premier coefficient : chargée manquante, la part concernée est dite", () => {
    const deux = estimer([jour("2026-11-02", 60), jour("2026-11-20", 60)], [taux("2026-11-15", "50")])
      .byEstablishment[0]!;
    const affiche = "Coefficient de charges patronales : 50 % (à valider par l'expert-comptable).";
    expect(deux.loadedHt.value).toBeNull();
    expect(deux.loadedHt.warnings).toEqual([
      affiche,
      `1 h travaillées avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`,
    ]);
    const toutes = estimer([jour("2026-11-02", 60)], []).byEstablishment[0]!;
    expect(toutes.loadedHt.warnings).toEqual([COEFFICIENT_MISSING]);
    expect(toutes.coefficient).toMatchObject({ value: null, status: "missing", reliability: "none", evidence: [] });
    const avecPrime = estimer([jour("2026-11-20", 60)], [taux("2026-11-15", "50")], {
      bonuses: [prime("2026-11-02", "10.00")],
    }).byEstablishment[0]!;
    expect(avecPrime.grossHt.value).toBe("22.00");
    expect(avecPrime.loadedHt.value).toBeNull();
    expect(avecPrime.loadedHt.warnings).toEqual([
      affiche,
      `Prime versée avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`,
    ]);
  });

  it("une prime sans aucune heure est une dépense de son jour ; seule, elle reste masquée sans le droit Équipe", () => {
    const seule = { paidLeavePct: "10", bonuses: [prime("2026-11-10", "100.00")] };
    const p = estimer([], [taux("2026-01-01", "40")], seule);
    expect([p.grossHt.value, p.loadedHt.value]).toEqual(["110.00", "154.00"]);
    expect(p.expenses.map((x) => [x.id, x.amountHt])).toEqual([["masse:est-a:2026-11-10:2026-11-10", "154"]]);
    const cache = estimer([], [taux("2026-01-01", "40")], { ...seule, confidential: true });
    expect(cache.byEstablishment[0]!.confidential).toBe(true);
    expect(cache.grossHt.value).toBeNull();
  });

  it("jours sans travail entre deux jours travaillés : une seule charge, du premier au dernier, avec sa preuve", () => {
    const p = estimer([jour("2026-11-02", 60), jour("2026-11-05", 60)], [taux("2026-01-01", "0")]);
    expect(p.expenses.map((x) => [x.periodStart, x.periodEnd, x.amountHt])).toEqual([
      ["2026-11-02", "2026-11-05", "24"],
    ]);
    const b = p.byEstablishment[0]!;
    expect(b.loadedHt.evidence).toEqual(["masse-salariale:est-a:2026-11-02:2026-11-05"]);
    expect(b.grossHt.evidence).toEqual(b.loadedHt.evidence);
  });

  it("un seul salarié chiffré sans le droit Équipe : ni montant, ni heure, ni preuve, même dans les avertissements", () => {
    const jours = [
      jour("2026-11-02", 60),
      jour("2026-11-20", 60),
      jour("2026-11-20", 60, { employeeId: "dir", rate: null, rateMethod: null }),
    ];
    const b = estimer(jours, [taux("2026-11-15", "50")], { confidential: true }).byEstablishment[0]!;
    const masque = [PAYROLL_NOT_DISCLOSED, COEFFICIENT_MISSING, PAYROLL_NOT_INCLUDED];
    expect(b.confidential).toBe(true);
    expect(b.warnings).toEqual(masque);
    expect(b.grossHt).toMatchObject({ value: null, warnings: masque, evidence: [] });
    expect(b.loadedHt).toMatchObject({ value: null, warnings: masque, evidence: [] });
    expect(b.missingRate).toEqual([]);
    expect(b.monthlyConvertedMinutes).toBe(0);
    const complet = estimer([jour("2026-11-20", 60)], [taux("2026-11-15", "50")], { confidential: true });
    expect(complet.byEstablishment[0]!.warnings).toEqual([PAYROLL_NOT_DISCLOSED, PAYROLL_NOT_INCLUDED]);
  });

  it("détail par salarié : rangé par nom, sans montant quand aucun taux n'est connu", () => {
    const p = estimer(
      [
        jour("2026-11-02", 60, { employeeId: "z" }),
        jour("2026-11-03", 30, { employeeId: "z", rate: null, rateMethod: null }),
        jour("2026-11-02", 60, { employeeId: "a", rate: null, rateMethod: null }),
      ],
      [taux("2026-01-01", "42")],
      { withDetail: true, employeeNames: { z: "Ana Fictif", a: "Bob Fictif" } },
    );
    expect(p.detail).toEqual([
      {
        establishmentId: E,
        employeeId: "z",
        name: "Ana Fictif",
        minutes: 90,
        missingMinutes: 30,
        grossHt: "12.00",
        rateMethod: "hourly",
      },
      {
        establishmentId: E,
        employeeId: "a",
        name: "Bob Fictif",
        minutes: 60,
        missingMinutes: 60,
        grossHt: null,
        rateMethod: null,
      },
    ]);
  });
});
