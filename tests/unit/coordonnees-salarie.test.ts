import { describe, expect, it } from "vitest";
import {
  birthDateError,
  contactInputError,
  contractYearErrors,
  ficheContactErrors,
  isPhoneComplete,
  isPostalCodePlausible,
  postalCodeError,
} from "@/lib/contact";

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
  it("code postal : quatre chiffres seuls refusés, codes étrangers avec leur pays acceptés (C02-302)", () => {
    for (const ok of ["75011", "97110", "B-1050", "CH-1200", "L-1009", "RO-010011", "SW1A 1AA"])
      expect(postalCodeError(ok), ok).toBeNull();
    for (const no of ["750", "7501", "750111"]) expect(postalCodeError(no), no).toContain("5 chiffres");
    for (const no of ["abc", "7", "75011 Paris centre"]) expect(postalCodeError(no), no).toContain("vérifiez-le");
    expect(contactInputError({ postalCode: "7501" })).toContain("5 chiffres");
    expect(contactInputError({ postalCode: "1050" }, { postalCode: "1050" })).toBeNull();
  });
  it("fiche tenue par le responsable : une erreur par case, l'ancienne valeur et deux numéros passent (C02-302)", () => {
    const fields = (...a: Parameters<typeof ficheContactErrors>) => ficheContactErrors(...a).map((x) => x.field);
    expect(fields({ phone: "0612", postalCode: "7501", emergencyPhone: "12" })).toEqual([
      "phone",
      "postalCode",
      "emergencyPhone",
    ]);
    const old = { phone: "poste 12", postalCode: "7501", emergencyPhone: "voisin" };
    expect(fields(old, old)).toEqual([]);
    expect(fields({ phone: "01 23 45 67 89 / 06 12 34 56 78", emergencyPhone: "Marie 06 12 34 56 78" })).toEqual([]);
    expect(fields({ phone: "+33 (0)1 23 45 67 89", postalCode: "75011", emergencyPhone: "+32 470 12 34 56" })).toEqual(
      [],
    );
    expect(fields({ phone: null, postalCode: null })).toEqual([]);
  });
  it("date de naissance : année en cours, date à venir ou siècle passé refusés (C02-303)", () => {
    const day = "2026-12-29";
    for (const ok of [null, "", "1995-03-01", "2013-12-29", "1926-12-29"]) expect(birthDateError(ok, day)).toBeNull();
    expect(birthDateError("2027-01-01", day)).toContain("pas encore passée");
    expect(birthDateError("2026-05-02", day)).toContain("aurait 0 an.");
    expect(birthDateError("2013-12-30", day)).toContain("aurait 12 ans.");
    expect(birthDateError("1905-05-02", day)).toContain("aurait 121 ans.");
    const fields = (b: string | null) => ficheContactErrors({ birthDate: "2026-05-02" }, { birthDate: b }, day).length;
    expect([fields(null), fields("2026-05-02")]).toEqual([1, 0]);
  });
  it("contrat et visites médicales : une année tapée de travers est refusée (C02-304)", () => {
    const day = "2026-12-29";
    const f = (startDate: string | null, endDate: string | null = null) =>
      contractYearErrors({ startDate, endDate }, day).map((x) => x.field);
    expect([f("2028-12-29"), f("1998-01-05"), f("2027-09-01", "2031-08-31"), f("", "2030-06-30")]).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect([f("2062-01-05"), f("2027-01-05", "2072-02-05"), f("", "2062-01-31")]).toEqual([
      ["startDate"],
      ["endDate"],
      ["endDate"],
    ]);
    const visit = (v: Parameters<typeof ficheContactErrors>[0], before = {}) =>
      ficheContactErrors(v, before, day).map((x) => x.field);
    expect(visit({ medicalVisitDate: "2026-12-29", medicalVisitNextDue: "2031-12-29" })).toEqual([]);
    expect(visit({ medicalVisitDate: "2027-12-01", medicalVisitNextDue: "2062-01-01" })).toEqual([
      "medicalVisitDate",
      "medicalVisitNextDue",
    ]);
    expect(visit({ medicalVisitDate: "2027-12-01" }, { medicalVisitDate: "2027-12-01" })).toEqual([]);
  });
});
