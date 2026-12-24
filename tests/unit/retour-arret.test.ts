import { describe, expect, it } from "vitest";
import { sickReturnOf } from "@/lib/team/leave";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";

// Audit RH du 21/12 (RH-11, loi n° 2024-364) : à la reprise après un arrêt, le salarié doit connaître ses congés et la
// date limite de report (15 mois à compter de cette information), dans le mois qui suit.
const sick = (from: string, n: number, kind = "maladie") =>
  Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
    kind,
    part: "journee",
  }));

describe("retour d'arrêt maladie", () => {
  it("arrêt fini : reprise, date d'information et report au moins jusqu'à 15 mois", () => {
    expect(sickReturnOf(sick("2026-11-02", 12), "2026-11-20")).toEqual({
      from: "2026-11-02",
      to: "2026-11-13",
      returnOn: "2026-11-14",
      informBy: "2026-12-14",
      carryAtLeastUntil: "2028-02-14",
    });
  });
  it("arrêt en cours, ou coupure de week-end : pas encore de retour", () => {
    expect(sickReturnOf(sick("2026-11-02", 30), "2026-11-20")).toBeNull();
    const split = [...sick("2026-11-02", 5), ...sick("2026-11-09", 5)];
    expect(sickReturnOf(split, "2026-11-08")).toBeNull();
    expect(sickReturnOf(split, "2026-11-16")?.from).toBe("2026-11-02");
  });
  it("plus d'un mois après la reprise, ou autre absence : rien", () => {
    expect(sickReturnOf(sick("2026-09-01", 5), "2026-11-20")).toBeNull();
    expect(sickReturnOf(sick("2026-11-02", 5, "conge_paye"), "2026-11-20")).toBeNull();
    expect(sickReturnOf(sick("2026-11-02", 5, "accident_travail"), "2026-11-20")?.to).toBe("2026-11-06");
  });
  it("RH · À faire : une ligne par salarié à informer", () => {
    const e: WatchEmployee = {
      id: "e1",
      name: "Camille Fictive",
      position: null,
      contract: { kind: "cdi", startDate: "2025-01-01", endDate: null, trialEndDate: null },
      hiredOn: "2025-01-01",
      dpaeMissing: false,
      workPermitExpiry: null,
      medicalVisitDate: "2025-01-10",
      medicalVisitNextDue: null,
      lastProfessionalReview: "2026-01-01",
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
      sickReturn: { to: "2026-11-13", informBy: "2026-12-14" },
    };
    const item = watchItems([e], "2026-11-20", { sensitive: false, yearEndBank: false }).find(
      (i) => i.key === "retour-arret-e1",
    );
    expect(item?.title).toContain("Camille Fictive");
    expect(item?.detail).toContain("avant le 14/12");
    expect(item?.href).toBe("/equipe/conges/e1#retour-arret");
  });
});
