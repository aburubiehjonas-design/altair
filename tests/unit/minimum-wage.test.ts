import { describe, expect, it } from "vitest";
import { SMIC_REFERENCE, belowSmic } from "@/lib/team/minimum-wage";

const c = (o: Partial<Parameters<typeof belowSmic>[0]>) => ({ kind: "cdi", weeklyHours: "35", hourlyRateGross: null, monthlyGross: null, ...o });
const ON = "2026-11-29";

describe("contrôle du SMIC", () => {
  it("montant de référence daté et sourcé", () => {
    expect(SMIC_REFERENCE.hourlyGross).toBe("12.31");
    expect(SMIC_REFERENCE.verifiedOn).toBe("2026-11-29");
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
  it("pas de contrôle : mineur, apprentissage, stage, dirigeant, rémunération absente", () => {
    expect(belowSmic(c({ hourlyRateGross: "10" }), "2010-01-01", ON)).toBeNull();
    expect(belowSmic(c({ hourlyRateGross: "10" }), "2008-11-29", ON)).toEqual({ rate: "10.00", smic: "12.31" });
    for (const kind of ["apprentissage", "professionnalisation", "stage", "dirigeant"]) expect(belowSmic(c({ kind, hourlyRateGross: "5" }), null, ON)).toBeNull();
    expect(belowSmic(c({}), null, ON)).toBeNull();
  });
});
