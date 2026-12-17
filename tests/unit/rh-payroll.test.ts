import { describe, expect, it } from "vitest";
import {
  bookedGap,
  bookedPayroll,
  compareYears,
  computePayrollTracking,
  minusOneYear,
  NO_POSITION,
  previousYearPeriod,
  productivity,
  type ActualRow,
  type PlannedRow,
} from "@/lib/finance";

// Données fictives uniquement.
const meta = { computedAt: "2026-12-13T00:00:00.000Z", isDemo: false };
const nov = { from: "2026-11-01", to: "2026-11-30" };

describe("RH › Masse salariale (v0.386) : période N-1", () => {
  it("recule d'un an, le 29 février devient le 28", () => {
    expect(minusOneYear("2026-12-13")).toBe("2025-12-13");
    expect(minusOneYear("2028-02-29")).toBe("2027-02-28");
    expect(previousYearPeriod({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      from: "2025-11-01",
      to: "2025-11-30",
    });
  });
});

describe("Paie déclarée (bulletins)", () => {
  it("aucune charge : Donnée manquante, jamais 0 €", () => {
    const f = bookedPayroll([], nov, meta);
    expect(f).toMatchObject({ value: null, status: "missing", reliability: "none" });
  });
  it("prorata des jours de la charge dans la période ; statut le plus faible", () => {
    const f = bookedPayroll(
      [
        { periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "12000.00", status: "real_validated" },
        // Charge d'octobre à novembre (61 jours) : 30/61 dans la période.
        { periodStart: "2026-10-01", periodEnd: "2026-11-30", amountHt: "610.00", status: "real_unvalidated" },
        { periodStart: "2026-12-01", periodEnd: "2026-12-31", amountHt: "999.00", status: "real_validated" },
      ],
      nov,
      meta,
    );
    expect(f.value).toBe("12300.00");
    expect(f.status).toBe("real_unvalidated");
    expect(f.warnings.join(" ")).toMatch(/déborde/);
  });
  it("une charge prévisionnelle rend le total prévisionnel", () => {
    expect(
      bookedPayroll(
        [{ periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "100", status: "forecast" }],
        nov,
        meta,
      ).status,
    ).toBe("forecast");
  });
});

describe("Comparaison avec l'an dernier", () => {
  const n = {
    actualLoaded: "11000.00",
    actualGross: "7857.14",
    actualMinutes: 60000,
    salesHt: "44000.00",
    ratioActual: "25.00",
    booked: "11500.00",
  };
  const n1 = {
    actualLoaded: "10000.00",
    actualGross: "7142.86",
    actualMinutes: 54000,
    salesHt: "40000.00",
    ratioActual: "25.00",
    booked: null,
  };
  const rows = compareYears(n, n1);
  const r = (k: string) => rows.find((x) => x.key === k)!;
  it("évolution en % pour les montants et les heures, en points pour le ratio", () => {
    expect(r("loaded")).toMatchObject({ delta: "1000.00", deltaPct: "10.00", higherIsWorse: true });
    expect(r("hours")).toMatchObject({ current: "60000", previous: "54000", delta: "6000", deltaPct: "11.11" });
    expect(r("ratio")).toMatchObject({ delta: "0.00", deltaPct: null });
    expect(r("sales").higherIsWorse).toBe(false);
  });
  it("une valeur absente d'un côté : pas d'évolution", () => {
    expect(r("booked")).toMatchObject({ current: "11500.00", previous: null, delta: null, deltaPct: null });
  });
  it("productivité = CA HT ÷ heures réelles", () => {
    expect(productivity("44000.00", 60000)).toBe("44.00");
    expect(productivity(null, 60000)).toBeNull();
    expect(productivity("100", 0)).toBeNull();
    expect(r("productivity")).toMatchObject({ current: "44.00", previous: "44.44" });
  });
  it("écart bulletins − estimation", () => {
    expect(bookedGap("11500.00", "11000.00")).toEqual({ amount: "500.00", pct: "4.55" });
    expect(bookedGap(null, "11000.00")).toBeNull();
  });
});

describe("Suivi par poste (v0.386)", () => {
  const E = "est-a";
  const pl = (employeeId: string, position: string | null, minutes: number): PlannedRow => ({
    establishmentId: E,
    employeeId,
    team: "Salle",
    date: "2026-11-02",
    minutes,
    rate: "12",
    published: true,
    position,
  });
  const ac = (employeeId: string, position: string | null, minutes: number): ActualRow => ({
    establishmentId: E,
    employeeId,
    team: "Salle",
    date: "2026-11-02",
    minutes,
    rate: "12",
    method: "validated",
    position,
  });
  it("regroupe par poste du contrat, heures sans poste à la fin, total = somme des postes", () => {
    const t = computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-08" },
      today: "2026-11-04",
      planned: [pl("eva", "Serveur", 420), pl("max", "Commis de cuisine", 420), pl("lou", null, 240)],
      actual: [ac("eva", "Serveur", 480), ac("max", "Commis de cuisine", 420), ac("lou", null, 240)],
      versions: [
        { establishmentId: E, effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: "Taux fictif" },
      ],
      salesByDay: new Map(),
      threshold: null,
      pendingClock: 0,
      paidLeavePct: "0", // hors provision de congés payés (testée dans payroll-tracking, FIN-06)
      isDemo: false,
      now: meta.computedAt,
    });
    expect(t.positions.map((p) => p.key)).toEqual(["Commis de cuisine", "Serveur", NO_POSITION]);
    // Serveur : 8 h × 12 × 1,4 = 134,40.
    expect(t.positions.find((p) => p.key === "Serveur")!.actual.loaded).toBe("134.40");
    expect(t.actualMinutes).toBe(1140);
    expect(t.plannedMinutes).toBe(1080);
    const sum = t.positions.reduce((s, p) => s + Number(p.actual.loaded), 0);
    expect(sum.toFixed(2)).toBe(t.actualLoaded.value);
  });
});
