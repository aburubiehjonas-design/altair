/** v0.394 : RH › Contrôle URSSAF, règles pures du dossier (liste ALTAIR à valider). */
import { describe, expect, it } from "vitest";
import {
  employeePieces,
  monthEnd,
  packGaps,
  packMonths,
  packSummary,
  permitRequired,
  registerGaps,
  type PackEmployeeInput,
} from "@/lib/team/inspection-pack";

const base: PackEmployeeInput = {
  contractKind: "cdi",
  hiredOn: "2026-09-01",
  registerGaps: [],
  dpae: { file: true, status: "enregistree", declaredOn: "2026-08-30", reference: "X1" },
  contract: { signed: true, pending: false, file: false },
  months: [{ month: "2026-11", signature: "signe", daysMissing: 0, planned: true }],
  permit: { nationality: "française", type: null, expiry: null, validFrom: null, pending: false, copy: false },
  medical: { lastVisit: "2026-09-20", nextDue: null, file: false },
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  today: "2026-12-13",
};
const st = (i: PackEmployeeInput) => Object.fromEntries(employeePieces(i).map((p) => [p.code, p.status]));

describe("dossier contrôle URSSAF", () => {
  it("période en mois, bornes, plafond", () => {
    expect(packMonths("2026-10", "2026-12", "2026-12-13")).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(packMonths("2026-12", "2026-10", "2026-12-13")).toMatch(/précéder/);
    expect(packMonths("2026-12", "2027-01", "2026-12-13")).toMatch(/mois en cours/);
    expect(packMonths("2025-01", "2026-12", "2026-12-13")).toMatch(/12 mois/);
    expect(packMonths("2026-13", "2026-12", "2026-12-13")).toBe("Période invalide.");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
  });

  it("autorisation de travail selon la nationalité", () => {
    expect(permitRequired("française")).toBe("non");
    expect(permitRequired("Portugaise")).toBe("non");
    expect(permitRequired("suisse")).toBe("non");
    expect(permitRequired("marocaine")).toBe("oui");
    expect(permitRequired(null)).toBe("inconnu");
    expect(permitRequired("monégasque")).toBe("inconnu");
  });

  it("salarié complet : tout est prêt, titre sans objet", () => {
    expect(st(base)).toEqual({
      registre: "ok",
      dpae: "ok",
      contrat: "ok",
      planning: "ok",
      presence: "ok",
      titre: "na",
      visite: "ok",
    });
  });

  it("manques : DPAE, contrat, planning non signé, jours sans pointage, fiche incomplète", () => {
    const s = st({
      ...base,
      registerGaps: registerGaps({ birthDate: null, nationality: "française", gender: null, position: "Serveur" }),
      dpae: { file: false, status: null, declaredOn: null, reference: null },
      contract: { signed: false, pending: false, file: false },
      months: [
        { month: "2026-10", signature: "signe", daysMissing: 0, planned: true },
        { month: "2026-11", signature: "non_signe", daysMissing: 2, planned: true },
      ],
    });
    expect(s).toMatchObject({
      registre: "alerte",
      dpae: "manquant",
      contrat: "manquant",
      planning: "alerte",
      presence: "alerte",
    });
    const p = employeePieces({ ...base, registerGaps: ["date de naissance", "sexe"] })[0]!;
    expect(p.detail).toContain("date de naissance, sexe");
  });

  it("DPAE déclarée sans accusé rangé, contrat en attente, dirigeant et stage", () => {
    expect(
      st({ ...base, dpae: { file: false, status: "enregistree", declaredOn: "2026-08-30", reference: null } }).dpae,
    ).toBe("alerte");
    expect(st({ ...base, contract: { signed: false, pending: true, file: false } }).contrat).toBe("alerte");
    expect(st({ ...base, contractKind: "dirigeant" })).toMatchObject({ dpae: "na", contrat: "na", visite: "na" });
    expect(st({ ...base, contractKind: "stage" }).dpae).toBe("na");
  });

  it("titre de travail : manquant, attendu, expiré, sans copie, prêt ; réservé sans droit", () => {
    const pm = {
      nationality: "marocaine",
      type: "Carte de résident",
      expiry: "2030-01-01",
      validFrom: null,
      pending: false,
      copy: true,
    };
    expect(st({ ...base, permit: pm }).titre).toBe("ok");
    expect(st({ ...base, permit: { ...pm, copy: false } }).titre).toBe("alerte");
    expect(st({ ...base, permit: { ...pm, type: null } }).titre).toBe("manquant");
    expect(st({ ...base, permit: { ...pm, pending: true } }).titre).toBe("manquant");
    expect(st({ ...base, permit: { ...pm, expiry: "2026-11-10" } }).titre).toBe("manquant");
    expect(st({ ...base, permit: { ...pm, nationality: null, type: null } }).titre).toBe("alerte");
    expect(st({ ...base, permit: null, medical: null })).toMatchObject({ titre: "reserve", visite: "reserve" });
  });

  it("rien au planning : planning et présence sans objet ; visite dépassée", () => {
    expect(
      st({ ...base, months: [{ month: "2026-11", signature: "aucun", daysMissing: 0, planned: false }] }),
    ).toMatchObject({ planning: "na", presence: "na" });
    expect(st({ ...base, medical: { lastVisit: "2024-01-01", nextDue: "2026-12-01", file: false } }).visite).toBe(
      "alerte",
    );
    // Sans date suivante : 5 ans au plus après la dernière (C02-234).
    expect(st({ ...base, medical: { lastVisit: "2021-01-01", nextDue: null, file: false } }).visite).toBe("alerte");
    expect(st({ ...base, medical: { lastVisit: null, nextDue: null, file: false } }).visite).toBe("manquant");
  });

  it("salarié parti : une date dépassée après son départ n'est pas un retard (C12-244)", () => {
    const visite = { lastVisit: "2024-01-01", nextDue: "2026-12-01", file: false };
    expect(st({ ...base, leftOn: "2026-11-20", medical: visite }).visite).toBe("ok");
    expect(st({ ...base, leftOn: "2026-12-05", medical: visite }).visite).toBe("alerte");
    // Fin de contrat à venir : le retard d'aujourd'hui reste un retard.
    expect(st({ ...base, leftOn: "2027-03-31", medical: visite }).visite).toBe("alerte");
    const titre = {
      nationality: "marocaine",
      type: "Carte de résident",
      expiry: "2026-11-25",
      validFrom: null,
      pending: false,
      copy: true,
    };
    expect(st({ ...base, permit: titre }).titre).toBe("manquant");
    expect(st({ ...base, leftOn: "2026-11-20", permit: titre }).titre).toBe("ok");
    expect(st({ ...base, leftOn: "2026-11-28", permit: titre }).titre).toBe("manquant");
  });

  it("résumé et liste « À faire » triée (manquant avant à vérifier)", () => {
    const rows = [
      {
        id: "a",
        name: "Zoé",
        pieces: employeePieces({ ...base, contract: { signed: false, pending: true, file: false } }),
      },
      {
        id: "b",
        name: "Ali",
        pieces: employeePieces({ ...base, dpae: { file: false, status: null, declaredOn: null, reference: null } }),
      },
    ];
    const s = packSummary(rows);
    expect(s).toMatchObject({ employees: 2, missing: 1, toCheck: 1, total: 12, ready: 10, pct: 83 });
    expect(packGaps(rows).map((g) => `${g.name}:${g.code}`)).toEqual(["Ali:dpae", "Zoé:contrat"]);
    expect(packSummary([]).pct).toBe(100);
  });
});
