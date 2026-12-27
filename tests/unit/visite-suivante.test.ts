/** Prochaine visite médicale quand aucune date suivante n'est notée (C02-234). Données fictives. */
import { describe, expect, it } from "vitest";
import { dossierItems } from "@/lib/team/dossier";
import { isNightWorker } from "@/lib/team/holiday-rights";
import { nextMedicalVisit, nightChangesVisit } from "@/lib/team/medical-visit";
import { addDays } from "@/lib/team/planning";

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

  it("travailleur de nuit : 3 ans, sauf suivi renforcé (C02-265)", () => {
    expect(nextMedicalVisit({ last: "2024-03-10", next: null, night: true })?.on).toBe("2027-03-10");
    expect(nextMedicalVisit({ last: "2024-03-10", next: null, night: true, reinforced: true })?.on).toBe("2026-03-10");
    // Les heures ne sont lues que si l'échéance peut changer.
    expect(nightChangesVisit({ last: null })).toBe(false);
    expect(nightChangesVisit({ last: "2024-03-10" })).toBe(true);
    expect(nightChangesVisit({ last: "2024-03-10" }, "2027-03-09")).toBe(false);
    expect(nightChangesVisit({ last: "2024-03-10" }, "2027-03-10")).toBe(true);
    expect(nightChangesVisit({ last: "2020-03-10", disability: true }, "2027-03-10")).toBe(false);
  });

  it("travail de nuit habituel : lu sur les derniers mois, pas sur l'année civile (C02-265)", () => {
    const today = "2027-01-04"; // un lundi
    /** `nights` nuits de `h` heures par semaine, de la semaine `from` à la semaine `to` avant aujourd'hui. */
    const rows = (from: number, to: number, nights: number, h: number) =>
      Array.from({ length: from - to + 1 }, (_, w) =>
        Array.from({ length: 4 }, (_, d) => ({
          date: addDays(today, -7 * (from - w) + d),
          minutes: 420,
          nightMin: d < nights ? h * 60 : 0,
        })),
      ).flat();
    expect(isNightWorker(rows(13, 1, 2, 3), today)).toBe(true);
    expect(isNightWorker(rows(13, 1, 1, 3), today)).toBe(false);
    expect(isNightWorker(rows(13, 1, 4, 2), today)).toBe(false);
    // Trois semaines de remplacement : pas un horaire habituel ; quatre, si.
    expect(isNightWorker(rows(3, 1, 4, 4), today)).toBe(false);
    expect(isNightWorker(rows(4, 1, 4, 4), today)).toBe(true);
    // Passé de jour depuis plus de treize semaines, moins de 280 h de nuit dans l'année ; puis plus de 280 h.
    const dayNow = rows(13, 1, 0, 0);
    expect(isNightWorker([...rows(30, 14, 4, 4), ...dayNow], today)).toBe(false);
    expect(isNightWorker([...rows(31, 14, 4, 4), ...dayNow], today)).toBe(true);
    // Les nuits d'il y a plus d'un an ne comptent plus.
    expect(isNightWorker([...rows(90, 60, 4, 4), ...dayNow], today)).toBe(false);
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
