/** Première visite médicale : une seule règle pour RH › À faire, le dossier du salarié et le contrôle (C02-259). Données fictives. */
import { describe, expect, it } from "vitest";
import { dossierItems, type DossierInput } from "@/lib/team/dossier";
import { employeePieces, packSummary, type PackEmployeeInput } from "@/lib/team/inspection-pack";
import { firstVisitDue } from "@/lib/team/medical-visit";

const pack: PackEmployeeInput = {
  contractKind: "cdi",
  hiredOn: "2026-12-01",
  registerGaps: [],
  dpae: { file: true, status: "enregistree", declaredOn: "2026-11-30", reference: "X1" },
  contract: { signed: true, pending: false, file: false },
  months: [{ month: "2026-12", signature: "a_signer", daysMissing: 2, planned: true }],
  permit: null,
  medical: { lastVisit: null, nextDue: null, file: false },
  periodStart: "2026-12-01",
  periodEnd: "2026-12-31",
  today: "2026-12-27",
};
const piece = (code: string, x: Partial<PackEmployeeInput>) =>
  employeePieces({ ...pack, ...x }).find((p) => p.code === code)!;

const dossier: DossierInput = {
  today: "2026-12-27",
  hasEmail: true,
  hasNir: true,
  hasIban: true,
  hasEmergency: true,
  nationality: "française",
  workPermitType: null,
  workPermitExpiry: null,
  medicalVisitDate: null,
  fileCategories: [],
  signedKinds: [],
  pendingKinds: [],
  hasContract: true,
  contractEnd: null,
};
const visite = (x: Partial<DossierInput>) => dossierItems({ ...dossier, ...x }).find((i) => i.code === "visite");

describe("première visite médicale", () => {
  it("délai selon le contrat et l'âge ; sans objet pour un stage, un dirigeant et un extra encore dans le délai", () => {
    const due = (kind: string, hiredOn = "2026-12-01", birthDate?: string) =>
      firstVisitDue({ hiredOn, kind, birthDate, on: "2026-12-27" });
    expect(due("cdi")).toEqual({ limit: "2027-03-01", late: false });
    expect(due("apprentissage")).toEqual({ limit: "2027-02-01", late: false });
    expect(due("saisonnier", "2026-09-01")).toEqual({ limit: "2026-11-30", late: true });
    expect(due("extra")).toBeNull();
    expect(due("extra", "2026-09-01")).toEqual({ limit: "2026-11-30", late: true });
    expect(due("extra", "2026-12-01", "2009-06-01")).toEqual({ limit: "2026-11-30", late: true });
    expect(due("stage", "2026-01-01")).toBeNull();
    expect(due("dirigeant", "2020-01-01")).toBeNull();
  });

  it("dossier du salarié : la date limite est dite, l'extra du moment n'est pas concerné", () => {
    expect(visite({ contractKind: "cdi", hiredOn: "2026-12-01" })).toMatchObject({
      status: "alerte",
      detail: "À faire au plus tard le 01/03/2027 : date à renseigner ou justificatif à déposer",
    });
    expect(visite({ contractKind: "cdi", hiredOn: "2026-09-01" })).toMatchObject({
      status: "manquant",
      detail: "À faire au plus tard le 30/11/2026, dépassé : date à renseigner ou justificatif à déposer",
    });
    expect(visite({ contractKind: "extra", hiredOn: "2026-12-20" })).toBeUndefined();
    expect(visite({ contractKind: "extra", hiredOn: "2026-12-20", fileCategories: ["sante"] })).toMatchObject({
      status: "ok",
    });
  });

  it("sans l'accès aux données de santé, le dossier dit seulement que la ligne est réservée", () => {
    const x = { medicalVisitDate: undefined, contractKind: "extra", hiredOn: "2026-12-20" };
    expect(visite(x)).toBeUndefined();
    expect(visite({ ...x, fileCategories: ["sante"] })).toBeUndefined();
    expect(visite({ ...x, contractKind: "cdi" })).toMatchObject({ status: "reserve" });
  });

  it("contrôle : à faire tant que le délai court, manquant ensuite, sans objet pour un extra, un stage ou un départ", () => {
    expect(piece("visite", {})).toMatchObject({ status: "alerte", detail: "À faire au plus tard le 01/03/2027" });
    expect(piece("visite", { hiredOn: "2026-09-01" })).toMatchObject({ status: "manquant" });
    expect(piece("visite", { contractKind: "extra" })).toMatchObject({ status: "na" });
    expect(piece("visite", { contractKind: "stage" })).toMatchObject({ status: "na" });
    expect(piece("visite", { leftOn: "2026-12-10" })).toMatchObject({ status: "na" });
  });

  it("contrôle : un contrat d'apprentissage se fait hors d'ALTAIR, c'est le Cerfa signé qui manque", () => {
    const contract = { signed: false, pending: false, file: false };
    expect(piece("contrat", { contractKind: "apprentissage", contract }).detail).toContain("Cerfa signé");
    expect(piece("contrat", { contract }).detail).toBe("Aucun contrat signé dans ALTAIR");
  });

  it("contrôle : aucune pièce de salarié réclamée à un dirigeant non salarié (C02-260)", () => {
    const permit = { nationality: null, type: null, expiry: null, validFrom: null, pending: false, copy: false };
    const all = employeePieces({ ...pack, contractKind: "dirigeant", registerGaps: ["sexe"], permit });
    expect(all.map((p) => p.status)).toEqual(all.map(() => "na"));
    const rows = [{ pieces: all }, { pieces: employeePieces(pack) }];
    expect(packSummary(rows).employees).toBe(1);
    expect(piece("presence", {})).toMatchObject({ status: "alerte" });
  });
});
