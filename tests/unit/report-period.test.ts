import { describe, expect, it } from "vitest";
import {
  csvAmount,
  csvCell,
  csvDoc,
  lastMonth,
  lastWeek,
  monthOf,
  periodLabel,
  previousPeriod,
  resolvePeriod,
  sameLastYear,
  weekOf,
} from "@/lib/reports/period";
import { parisHour, publicAppUrl } from "@/lib/scheduler-commun";

describe("périodes des rapports", () => {
  it("mois, semaine (lundi-dimanche), mois et semaine écoulés", () => {
    expect(monthOf("2026-02-14")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(weekOf("2026-11-28")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(weekOf("2026-11-23")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(lastMonth("2026-01-01")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(lastWeek("2026-11-30")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
  });
  it("période précédente : mois précédent entier, sinon même durée juste avant", () => {
    expect(previousPeriod({ from: "2026-03-01", to: "2026-03-31" })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    // Un week-end face au week-end d'avant (C19-175) ; un jour seul, face à la veille.
    expect(previousPeriod({ from: "2026-12-19", to: "2026-12-20" })).toEqual({ from: "2026-12-12", to: "2026-12-13" });
    expect(previousPeriod({ from: "2026-12-19", to: "2026-12-19" })).toEqual({ from: "2026-12-18", to: "2026-12-18" });
    expect(previousPeriod({ from: "2026-11-23", to: "2026-11-29" })).toEqual({ from: "2026-11-16", to: "2026-11-22" });
    expect(previousPeriod({ from: "2026-11-01", to: "2026-11-28" })).toEqual({ from: "2026-10-04", to: "2026-10-31" });
  });
  it("préréglages et période personnalisée bornée", () => {
    expect(resolvePeriod(undefined, undefined, undefined, "2026-11-28")).toEqual({
      period: { from: "2026-10-01", to: "2026-10-31" },
      preset: "mois-dernier",
    });
    expect(resolvePeriod("mois", undefined, undefined, "2026-11-28").period).toEqual({
      from: "2026-11-01",
      to: "2026-11-28",
    });
    expect(resolvePeriod("perso", "2026-11-05", "2026-11-10", "2026-11-28")).toEqual({
      period: { from: "2026-11-05", to: "2026-11-10" },
      preset: "perso",
    });
    expect(resolvePeriod("perso", "2026-11-10", "2026-11-05", "2026-11-28").preset).toBe("mois-dernier");
    expect(resolvePeriod("perso", "2026-11-05", "2026-12-31", "2026-11-28").preset).toBe("mois-dernier");
    expect(resolvePeriod("perso", "2024-01-01", "2026-11-01", "2026-11-28").preset).toBe("mois-dernier");
  });
  it("libellés", () => {
    expect(periodLabel({ from: "2026-10-01", to: "2026-10-31" })).toBe("octobre 2026");
    expect(periodLabel({ from: "2026-11-23", to: "2026-11-29" })).toBe("du 23/11/2026 au 29/11/2026");
  });
});

describe("CSV pour Excel", () => {
  it("séparateur ;, guillemets, formules neutralisées, montants à virgule", () => {
    expect(csvCell('Le "Bistrot"; Paris')).toBe('"Le ""Bistrot""; Paris"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-12,50")).toBe("-12,50");
    expect(csvCell(null)).toBe("");
    expect(csvAmount("1234.5000")).toBe("1234,50");
    expect(csvAmount(null)).toBe("");
    expect(csvDoc(["A", "B"], [["1", null]])).toBe("﻿A;B\r\n1;");
  });
});

describe("planificateur", () => {
  it("adresse publique et heure de Paris", () => {
    expect(publicAppUrl({ APP_URL: "https://x.example/" } as unknown as NodeJS.ProcessEnv)).toBe("https://x.example");
    expect(publicAppUrl({ ALTAIR_DOMAIN: "altair.example.fr" } as unknown as NodeJS.ProcessEnv)).toBe(
      "https://altair.example.fr",
    );
    expect(publicAppUrl({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(parisHour(new Date("2026-11-30T06:30:00Z"))).toBe(7);
    expect(parisHour(new Date("2026-07-01T04:30:00Z"))).toBe(6);
  });
});

describe("même période un an avant (N-1)", () => {
  it("mois entier, période libre, 29 février", () => {
    expect(sameLastYear({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(sameLastYear({ from: "2029-02-01", to: "2029-02-28" })).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(sameLastYear({ from: "2028-02-23", to: "2028-02-29" })).toEqual({ from: "2027-02-23", to: "2027-02-28" });
    expect(sameLastYear({ from: "2026-11-23", to: "2026-11-29" })).toEqual({ from: "2025-11-23", to: "2025-11-29" });
  });
});
