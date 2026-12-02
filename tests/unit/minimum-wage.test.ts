import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { SMIC_REFERENCE, belowSmic, smicOn, weightedWeeklyHours } from "@/lib/team/minimum-wage";

const c = (o: Partial<Parameters<typeof belowSmic>[0]>) => ({ kind: "cdi", weeklyHours: "35", hourlyRateGross: null, monthlyGross: null, ...o });
const ON = "2026-11-29";

describe("contrôle du SMIC", () => {
  it("REG-004 : montant daté, celui en vigueur à la date contrôlée", () => {
    expect(SMIC_REFERENCE.verifiedOn).toBe("2026-12-02");
    expect(smicOn("2026-11-30")).toBe("12.31");
    expect(smicOn("2026-12-01")).toBe("12.51");
    expect(smicOn("2026-05-31")).toBe("12.02");
    expect(smicOn("2024-10-31")).toBeNull();
    // 12,40 € : conforme en novembre, en dessous du SMIC à partir du 1er décembre 2026.
    expect(belowSmic(c({ hourlyRateGross: "12.40" }), null, "2026-11-30")).toBeNull();
    expect(belowSmic(c({ hourlyRateGross: "12.40" }), null, "2026-12-01")).toEqual({ rate: "12.40", smic: "12.51" });
  });
  it("REG-004 : au-delà de 35 h, le salaire mensuel est rapporté aux heures majorées (HCR)", () => {
    expect(weightedWeeklyHours(new D(39)).toFixed()).toBe("39.4");
    expect(weightedWeeklyHours(new D(45)).toFixed()).toBe("47.2");
    // 39 h payées 2 000 € : 2 000 / (39,4 × 52 / 12) = 11,71 € < 12,51 € ; sur 39 h non majorées on aurait 11,83 €.
    expect(belowSmic(c({ weeklyHours: "39", monthlyGross: "2000.00" }), null, "2026-12-01")).toEqual({ rate: "11.71", smic: "12.51" });
    expect(belowSmic(c({ weeklyHours: "39", monthlyGross: "2140.00" }), null, "2026-12-01")).toBeNull();
  });
  it("REG-004 : mineur contrôlé au plancher abattu (−20 % avant 17 ans, −10 % de 17 à 18 ans)", () => {
    expect(belowSmic(c({ hourlyRateGross: "10.01" }), "2010-01-01", "2026-12-01")).toBeNull(); // 16 ans : plancher 12,51 × 0,8 = 10,008 → 10,01 €
    expect(belowSmic(c({ hourlyRateGross: "9.50" }), "2010-01-01", "2026-12-01")).toEqual({ rate: "9.50", smic: "10.01" });
    expect(belowSmic(c({ hourlyRateGross: "11" }), "2009-06-01", "2026-12-01")).toEqual({ rate: "11.00", smic: "11.26" });
  });
  it("taux horaire saisi : signalé en dessous, pas à partir du SMIC (arrondi au centime)", () => {
    expect(belowSmic(c({ hourlyRateGross: "12.1000" }), null, ON)).toEqual({ rate: "12.10", smic: "12.31" });
    expect(belowSmic(c({ hourlyRateGross: "12.3100" }), null, ON)).toBeNull();
    expect(belowSmic(c({ hourlyRateGross: "12.3060" }), null, ON)).toBeNull();
    expect(belowSmic(c({ hourlyRateGross: "15" }), null, ON)).toBeNull();
  });
  it("salaire mensuel : ramené à l'heure sur h × 52 / 12", () => {
    // 35 h → 151,67 h par mois ; 1 800 € / 151,666… = 11,87 €.
    expect(belowSmic(c({ monthlyGross: "1800.00" }), null, ON)).toEqual({ rate: "11.87", smic: "12.31" });
    expect(belowSmic(c({ monthlyGross: "1867.02" }), null, ON)).toBeNull();
    expect(belowSmic(c({ monthlyGross: "1800.00", weeklyHours: null }), null, ON)).toBeNull();
  });
  it("pas de contrôle : apprentissage, stage, dirigeant, rémunération absente", () => {
    expect(belowSmic(c({ hourlyRateGross: "10" }), "2008-11-29", ON)).toEqual({ rate: "10.00", smic: "12.31" });
    for (const kind of ["apprentissage", "professionnalisation", "stage", "dirigeant"]) expect(belowSmic(c({ kind, hourlyRateGross: "5" }), null, ON)).toBeNull();
    expect(belowSmic(c({}), null, ON)).toBeNull();
  });
});
