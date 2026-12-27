import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { SMIC_REFERENCE, belowMinimum, belowSmic, smicOn, weightedWeeklyHours } from "@/lib/team/minimum-wage";
import { hcrMinimumOn, minimumHourlyOn, tauxAPreremplir } from "@/lib/team/minimum-wage";

const c = (o: Partial<Parameters<typeof belowSmic>[0]>) => ({
  kind: "cdi",
  weeklyHours: "35",
  hourlyRateGross: null,
  monthlyGross: null,
  ...o,
});
const ON = "2026-11-29";

describe("contrôle du SMIC", () => {
  it("REG-004 : montant daté, celui en vigueur à la date contrôlée", () => {
    expect(SMIC_REFERENCE.verifiedOn).toBe("2026-12-05");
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
    expect(belowSmic(c({ weeklyHours: "39", monthlyGross: "2000.00" }), null, "2026-12-01")).toEqual({
      rate: "11.71",
      smic: "12.51",
    });
    expect(belowSmic(c({ weeklyHours: "39", monthlyGross: "2140.00" }), null, "2026-12-01")).toBeNull();
  });
  it("REG-004 : mineur contrôlé au plancher abattu (−20 % avant 17 ans, −10 % de 17 à 18 ans)", () => {
    expect(belowSmic(c({ hourlyRateGross: "10.01" }), "2010-01-01", "2026-12-01")).toBeNull(); // 16 ans : plancher 12,51 × 0,8 = 10,008 → 10,01 €
    expect(belowSmic(c({ hourlyRateGross: "9.50" }), "2010-01-01", "2026-12-01")).toEqual({
      rate: "9.50",
      smic: "10.01",
    });
    expect(belowSmic(c({ hourlyRateGross: "11" }), "2009-06-01", "2026-12-01")).toEqual({
      rate: "11.00",
      smic: "11.26",
    });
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
    for (const kind of ["apprentissage", "professionnalisation", "stage", "dirigeant"])
      expect(belowSmic(c({ kind, hourlyRateGross: "5" }), null, ON)).toBeNull();
    expect(belowSmic(c({}), null, ON)).toBeNull();
  });
});

describe("bouton SMIC : SMIC ou minimum HCR, le plus élevé, à la date de début", () => {
  it("grille HCR datée (avenant 36, 1er novembre 2026)", () => {
    expect(hcrMinimumOn("II", "1", "2026-11-01")).toMatchObject({ hourlyGross: "12.58" });
    expect(hcrMinimumOn("V", "3", "2026-12-05")?.hourlyGross).toBe("28.68");
    expect(hcrMinimumOn("II", "1", "2026-10-31")).toBeNull();
    expect(hcrMinimumOn("", "1", "2026-12-05")).toBeNull();
  });
  it("niveau I sous le SMIC de décembre 2026 : le SMIC s'applique", () => {
    expect(minimumHourlyOn("I", "3", "2026-12-05")).toEqual({
      hourlyGross: "12.51",
      smic: "12.51",
      hcr: "12.47",
      source: "smic",
    });
    expect(minimumHourlyOn("I", "3", "2026-11-15")).toEqual({
      hourlyGross: "12.47",
      smic: "12.31",
      hcr: "12.47",
      source: "hcr",
    });
  });
  it("niveau au-dessus du SMIC : minimum HCR ; sans niveau : SMIC", () => {
    expect(minimumHourlyOn("III", "2", "2026-12-05")).toMatchObject({ hourlyGross: "13.81", source: "hcr" });
    expect(minimumHourlyOn("", "", "2026-12-05")).toEqual({
      hourlyGross: "12.51",
      smic: "12.51",
      hcr: null,
      source: "smic",
    });
    expect(minimumHourlyOn(null, null, "2020-01-01")).toBeNull();
  });
});

describe("contrôle du minimum : SMIC ou grille HCR, le plus élevé (C02-135)", () => {
  const h = (o: Record<string, unknown>) => ({ ...c({}), hourlyRateGross: "12.60", level: "II", step: "3", ...o });
  const on = "2026-12-05";
  it("au-dessus du SMIC mais sous le minimum du niveau : signalé avec le montant à atteindre", () => {
    expect(belowMinimum(h({}), null, on)).toEqual({ rate: "12.60", minimum: "13.43", source: "hcr", level: "II-3" });
    expect(belowMinimum(h({ hourlyRateGross: "13.43" }), null, on)).toBeNull();
  });
  it("salaire mensuel de 39 h : comparé majorations comprises", () => {
    expect(
      belowMinimum(h({ hourlyRateGross: null, monthlyGross: "2200.00", weeklyHours: "39" }), null, on),
    ).toMatchObject({ rate: "12.89", source: "hcr" });
    expect(belowMinimum(h({ hourlyRateGross: null, monthlyGross: "2300.00", weeklyHours: "39" }), null, on)).toBeNull();
  });
  it("niveau I, sans niveau, mineur ou forfait en jours : le SMIC seul", () => {
    expect(belowMinimum(h({ level: "I", hourlyRateGross: "12.40" }), null, on)).toEqual({
      rate: "12.40",
      minimum: "12.51",
      source: "smic",
    });
    expect(belowMinimum(h({ level: null, step: null }), null, on)).toBeNull();
    expect(belowMinimum(h({}), "2009-06-01", on)).toBeNull();
    expect(belowMinimum(h({ level: "V", timeMeasure: "jours" }), null, on)).toBeNull();
    expect(belowMinimum(h({ kind: "apprentissage", hourlyRateGross: "5" }), null, on)).toBeNull();
  });
});

describe("taux prérempli dans les formulaires de contrat", () => {
  const f = (o: Partial<Parameters<typeof tauxAPreremplir>[0]>) =>
    tauxAPreremplir({
      kind: "cdi",
      level: "I",
      step: "2",
      start: "",
      today: "2026-12-26",
      hourly: "",
      monthly: "",
      proposed: "",
      ...o,
    });
  const propose = { hourly: "12,51", monthly: "1897,35", proposed: "12,51" };
  it("suit la date de début et le poste tant que personne ne l'a corrigé (C12-156)", () => {
    expect(f({})).toBe("12,51");
    expect(f({ ...propose, start: "2026-10-01" })).toBe("12,31");
    expect(f({ ...propose, level: "II", step: "2" })).toBe("12,80");
    expect(f({ ...propose, hourly: "14" })).toBeNull();
  });
  it("ne propose rien pour un stage ou une alternance (C12-157)", () => {
    for (const kind of ["stage", "apprentissage", "professionnalisation"]) {
      expect(f({ kind })).toBe("");
      expect(f({ kind, ...propose })).toBe("");
      expect(f({ kind, ...propose, hourly: "9,50" })).toBeNull();
    }
  });
  it("ne remplace jamais un salaire mensuel enregistré sans taux horaire (C12-158)", () => {
    expect(f({ monthly: "2450" })).toBeNull();
    expect(f({ monthly: "2450", level: "II", step: "1" })).toBeNull();
    expect(f({ monthly: "900", kind: "apprentissage" })).toBeNull();
  });
});
