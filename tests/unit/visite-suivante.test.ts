/** Prochaine visite médicale quand aucune date suivante n'est notée (C02-234). Données fictives. */
import { describe, expect, it } from "vitest";
import { dossierItems } from "@/lib/team/dossier";
import { nextMedicalVisit } from "@/lib/team/medical-visit";

describe("prochaine visite médicale", () => {
  it("aucune date : rien ; visite faite : 5 ans au plus, 2 ans en suivi renforcé, 3 ans avec une RQTH (C02-264)", () => {
    expect(nextMedicalVisit({ last: null, next: null })).toBeNull();
    expect(nextMedicalVisit({ last: "2022-02-28", next: null })).toEqual({ on: "2027-02-28", legal: true });
    expect(nextMedicalVisit({ last: "2024-02-29", next: null, reinforced: true })).toEqual({
      on: "2026-02-28",
      legal: true,
    });
    expect(nextMedicalVisit({ last: "2024-03-10", next: null, disability: true })?.on).toBe("2027-03-10");
    expect(nextMedicalVisit({ last: "2024-03-10", next: null, disability: true, reinforced: true })?.on).toBe(
      "2026-03-10",
    );
  });

  it("la date saisie l'emporte si elle est plus proche ; dépassée par une visite faite depuis, elle ne compte plus", () => {
    expect(nextMedicalVisit({ last: "2024-01-10", next: "2027-01-10" })).toEqual({ on: "2027-01-10", legal: false });
    expect(nextMedicalVisit({ last: null, next: "2030-01-01" })).toEqual({ on: "2030-01-01", legal: false });
    expect(nextMedicalVisit({ last: "2024-01-10", next: "2031-01-10" })).toEqual({ on: "2029-01-10", legal: true });
    expect(nextMedicalVisit({ last: "2026-12-10", next: "2026-12-01" })).toEqual({ on: "2031-12-10", legal: true });
  });

  it("dossier du salarié : une visite trop ancienne n'est plus en règle", () => {
    const visite = (medicalVisitNext: string) =>
      dossierItems({
        today: "2026-12-27",
        hasEmail: true,
        hasNir: true,
        hasIban: true,
        hasEmergency: true,
        nationality: "française",
        workPermitType: null,
        workPermitExpiry: null,
        medicalVisitDate: "2021-11-02",
        medicalVisitNext,
        fileCategories: [],
        signedKinds: [],
        pendingKinds: [],
        hasContract: true,
        contractEnd: null,
      }).find((i) => i.code === "visite");
    expect(visite("2026-11-02")).toMatchObject({ status: "alerte", detail: "À refaire, au plus tard le 02/11/2026" });
    expect(visite("2026-12-27")).toMatchObject({ status: "ok" });
  });
});
