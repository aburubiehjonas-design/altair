import { describe, expect, it } from "vitest";
import { contactInputError, isPhoneComplete, isPostalCodePlausible } from "@/lib/contact";

describe("coordonnées tapées par le salarié", () => {
  it("numéros français et étrangers acceptés, numéros incomplets refusés", () => {
    for (const ok of ["06 11 22 33 44", "0145678901", "+33 6 11 22 33 44", "+32 470 12 34 56", "0039 333 1234567"])
      expect(isPhoneComplete(ok), ok).toBe(true);
    for (const no of ["12", "061122", "abc", "06 11 22 33 4a"]) expect(isPhoneComplete(no), no).toBe(false);
  });
  it("codes postaux français et étrangers", () => {
    for (const ok of ["75011", "1050", "SW1A 1AA", "2A004"]) expect(isPostalCodePlausible(ok), ok).toBe(true);
    for (const no of ["abc", "7", "75011 Paris centre"]) expect(isPostalCodePlausible(no), no).toBe(false);
  });
  it("champ vide accepté ; ancienne valeur laissée telle quelle ne bloque pas le reste", () => {
    expect(contactInputError({ phone: null, postalCode: null, emergencyPhone: null })).toBeNull();
    expect(contactInputError({ phone: "poste 12" }, { phone: "poste 12" })).toBeNull();
    expect(contactInputError({ emergencyPhone: "12" })).toContain("prévenir");
  });
  it("personne à prévenir : jamais son propre numéro, sans bloquer une fiche déjà enregistrée ainsi", () => {
    const own = "+33611223344";
    expect(contactInputError({ phone: "06 11 22 33 44", emergencyPhone: "0611223344" })).toContain("propre numéro");
    expect(contactInputError({ emergencyPhone: "06 11 22 33 44" }, { phone: own })).toContain("propre numéro");
    expect(contactInputError({ phone: own, emergencyPhone: "0611223355" })).toBeNull();
    expect(contactInputError({ phone: own, emergencyPhone: own }, { phone: own, emergencyPhone: own })).toBeNull();
  });
});
