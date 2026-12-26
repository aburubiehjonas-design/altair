import { describe, expect, it } from "vitest";
import {
  currentWorkPermit,
  employeeWorkPermits,
  legacyWorkPermitFields,
  searchWorkPermitTypes,
  WORK_PERMIT_TYPES,
  workPermitPending,
  type WorkPermit,
} from "@/lib/team/work-permits";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";
import { maskPersonalData } from "@/lib/services/core/audit";

// Autorisations de travail (v0.326). Données fictives.
const P = (p: Partial<WorkPermit>): WorkPermit => ({
  type: null,
  number: null,
  validFrom: null,
  expiry: null,
  authorizationDate: null,
  pending: false,
  ...p,
});

describe("liste des types de document", () => {
  it("contient les titres demandés, sans doublon", () => {
    const labels = WORK_PERMIT_TYPES.map((t) => t.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const l of [
      "Autorisation provisoire de séjour",
      "Carte de résident longue durée-UE",
      "Carte de séjour « Compétences et talents »",
      "Carte de séjour « Collaborateur détaché ICT »",
      "Carte de séjour « Étudiant Algérien »",
      "Visa de court séjour Schengen",
      "Visa vacances-travail",
      "VLS-TS* ou Carte de séjour « Salarié »",
      "VLS-TS* ou Carte de séjour « Vie privée et familiale »",
      "VLS-TS* ou Carte de séjour « Travailleur temporaire »",
      "VLS-TS* ou Carte de séjour « Étudiant »",
    ])
      expect(labels).toContain(l);
    for (const l of labels) expect(l.length).toBeLessThanOrEqual(160);
  });
  it("étudiant algérien : autorisation de travail et 50 %, pas la règle des 964 heures (C02-126)", () => {
    const hint = (l: string) => WORK_PERMIT_TYPES.find((t) => t.label === l)!.hint;
    expect(hint("Carte de séjour « Étudiant Algérien »")).toMatch(/Autorisation de travail .*50 %/);
    expect(hint("Carte de séjour « Étudiant Algérien »")).not.toMatch(/964/);
    expect(hint("VLS-TS* ou Carte de séjour « Étudiant »")).toMatch(/964/);
  });
  it("recherche sans accents ni casse, par mot-clé", () => {
    expect(searchWorkPermitTypes("etudiant algerien").map((t) => t.label)).toContain(
      "Carte de séjour « Étudiant Algérien »",
    );
    expect(searchWorkPermitTypes("APS").length).toBeGreaterThanOrEqual(3);
    expect(searchWorkPermitTypes("recepisse").length).toBe(2);
    expect(searchWorkPermitTypes("")).toHaveLength(WORK_PERMIT_TYPES.length);
    expect(searchWorkPermitTypes("zzz")).toEqual([]);
  });
});

describe("saisie", () => {
  it("retire les cartes vides, exige un type et des dates cohérentes", () => {
    expect(
      workPermitsSchema.parse([
        { type: "", number: "" },
        { type: "Visa vacances-travail", number: "X1" },
      ]),
    ).toHaveLength(1);
    expect(workPermitsSchema.safeParse([{ number: "123" }]).success).toBe(false);
    const r = workPermitsSchema.safeParse([
      { type: "Visa vacances-travail", validFrom: "2027-01-01", expiry: "2026-01-01" },
    ]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual([0, "expiry"]);
    expect(workPermitsSchema.parse([{ pending: true }])).toHaveLength(1);
  });
});

describe("autorisation en cours", () => {
  it("prend le document reçu qui expire le plus tard (sans fin = en tête)", () => {
    const old = P({
      type: "Récépissé de renouvellement portant la mention « Autorise son titulaire à travailler »",
      expiry: "2026-03-01",
    });
    const card = P({ type: "VLS-TS* ou Carte de séjour « Salarié »", number: "A1", expiry: "2028-05-01" });
    const waiting = P({ type: "VLS-TS* ou Carte de séjour « Salarié »", expiry: "2030-01-01", pending: true });
    expect(currentWorkPermit([old, card, waiting])).toBe(card);
    expect(legacyWorkPermitFields([old, card])).toEqual({
      workPermitType: card.type,
      workPermitNumber: "A1",
      workPermitExpiry: "2028-05-01",
    });
    expect(currentWorkPermit([card, P({ type: "Carte de résident permanent" })])?.type).toBe(
      "Carte de résident permanent",
    );
    expect(legacyWorkPermitFields([])).toEqual({
      workPermitType: null,
      workPermitNumber: null,
      workPermitExpiry: null,
    });
  });
  it("reprend l'ancien titre unique des fiches d'avant", () => {
    expect(
      employeeWorkPermits({
        workPermits: [],
        workPermitType: "Carte de séjour",
        workPermitNumber: "9",
        workPermitExpiry: "2027-01-01",
      }),
    ).toEqual([P({ type: "Carte de séjour", number: "9", expiry: "2027-01-01" })]);
    expect(
      employeeWorkPermits({ workPermits: null, workPermitType: null, workPermitNumber: null, workPermitExpiry: null }),
    ).toEqual([]);
  });
  it("« pas encore reçue » : alerte rouge tant qu'aucun document reçu n'est valable", () => {
    const pending = P({ type: "VLS-TS* ou Carte de séjour « Salarié »", pending: true });
    expect(workPermitPending([pending], "2026-12-11")).toBe(true);
    expect(workPermitPending([pending, P({ type: "Visa vacances-travail", expiry: "2027-01-01" })], "2026-12-11")).toBe(
      false,
    );
    expect(workPermitPending([pending, P({ type: "Visa vacances-travail", expiry: "2026-01-01" })], "2026-12-11")).toBe(
      true,
    );
    const e: WatchEmployee = {
      id: "e1",
      name: "Salarié Test",
      position: null,
      contract: null,
      hiredOn: null,
      dpaeMissing: false,
      workPermitExpiry: null,
      workPermitPending: true,
      medicalVisitDate: null,
      medicalVisitNextDue: null,
      lastProfessionalReview: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
    };
    expect(
      watchItems([e], "2026-12-11", { sensitive: true, yearEndBank: false }).map((i) => [i.title, i.severity]),
    ).toContainEqual(["Autorisation de travail non reçue", "rouge"]);
    expect(watchItems([e], "2026-12-11", { sensitive: false, yearEndBank: false })).toEqual([]);
  });
  it("jamais en clair au journal d'audit", () => {
    const m = maskPersonalData("employee", {
      workPermits: [P({ type: "Visa vacances-travail", number: "SECRET" })],
    }) as Record<string, unknown>;
    expect(JSON.stringify(m)).not.toContain("SECRET");
  });
});
