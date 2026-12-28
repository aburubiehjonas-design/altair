import { describe, expect, it } from "vitest";
import { ExactSum } from "@/lib/finance/exact-sum";
import { dpaeXmlCheck, nirKeyValid, splitNir, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { normalizeIban, normalizeNir } from "@/lib/team/hr";
import { missedOutShift } from "@/lib/team/missed-out";
import { nameScore, namesSomeone } from "@/lib/team/payslip-split";
import { dstWeekendDays, plannedVu, shiftEncoreVu, shiftVu } from "@/lib/team/planning";
import { packShiftStates, unpackShiftStates } from "@/lib/team/shift-state-pack";

/** Paie, contrats et horaires, à chaque limite. Données fictives, attendus calculés à la main. */
describe("numéros officiels", () => {
  it("sécurité sociale et IBAN", () => {
    // 97 − (1900175001001 mod 97) = 96 ; Corse, 2A lu 19 : 97 − (1900119001001 mod 97) = 56.
    expect(normalizeNir("1 90 01 75 001 001 96")).toBe("190017500100196");
    expect([normalizeNir("190017500100195"), normalizeNir("590017500100196"), normalizeNir("1900175001001")]).toEqual([
      null,
      null,
      null,
    ]);
    expect(normalizeNir("190012A00100156")).toBe("190012A00100156");
    expect(splitNir("1 90 01 75 001 001")).toEqual({ id: "1900175001001", key: null });
    expect(splitNir("190017500100196")).toEqual({ id: "1900175001001", key: "96" });
    expect([splitNir("390017500100196"), splitNir("19001750010019"), splitNir(null)]).toEqual([null, null, null]);
    expect([nirKeyValid("1900175001001", "96"), nirKeyValid("1900175001001", "95")]).toEqual([true, false]);
    // Exemple public de la norme.
    expect(normalizeIban("IBAN : GB82 WEST 1234 5698 7654 32")).toBe("GB82WEST12345698765432");
    expect(normalizeIban("GB83 WEST 1234 5698 7654 32")).toBeNull();
  });

  const bon: DpaeXmlInput = {
    employer: {
      siret: "12345678901234",
      legalName: "Maison Exemple",
      apeCode: "56.10A",
      urssafCode: "117",
      street: "1 rue du Test",
      postalCode: "75001",
      city: "Paris",
    },
    employee: {
      birthName: "Exemple",
      usualName: null,
      firstName: "Camille",
      gender: "M",
      nir: "190017500100196",
      birthDate: "1990-01-15",
      birthPlace: "Paris",
      birthDepartment: "75",
    },
    contract: {
      nature: "CDI",
      startDate: "2026-12-10",
      hireTime: "09:00",
      endDate: null,
      healthServiceCode: "001",
      trialDays: null,
    },
  };
  const champs = (em: object, p: object = {}) =>
    dpaeXmlCheck(
      { ...bon, employer: { ...bon.employer, ...em }, employee: { ...bon.employee, ...p } },
      "2026-12-01",
    ).map((a) => a.field);
  it("déclaration d'embauche : chaque champ refusé pour sa raison", () => {
    expect(champs({})).toEqual([]);
    for (const siret of ["123456789012345", "1234567890123", "a12345678901234", null])
      expect(champs({ siret })).toEqual(["siret"]);
    expect([champs({ apeCode: "5610" }), champs({ apeCode: "5610a" })]).toEqual([[], []]);
    for (const apeCode of ["561A", "5610AB", "A5610A", null]) expect(champs({ apeCode })).toEqual(["apeCode"]);
    for (const urssafCode of ["11", "1175", null]) expect(champs({ urssafCode })).toEqual(["urssafCode"]);
    for (const postalCode of ["00000", "7500", "750011"]) expect(champs({ postalCode })).toEqual(["postalCode"]);
    expect(champs({}, { gender: "F" })).toEqual(["nir"]);
    expect(champs({}, { gender: "F", nir: "290017500100146" })).toEqual([]);
    expect(champs({}, { nir: "290017500100146" })).toEqual(["nir"]);
    expect(champs({}, { nir: "190017500100195" })).toEqual(["nir"]);
    expect(champs({}, { birthDate: "1990-02-15" })).toEqual(["nir"]);
    expect(champs({}, { nir: null, birthDate: "2026-12-01" })).toEqual(["birthDate"]);
    expect(champs({}, { nir: null, birthDate: "2026-11-30" })).toEqual([]);
  });
});

describe("départ oublié", () => {
  // Hiver : Paris = UTC + 1. Service de 9 h à 15 h, soit 8 h à 14 h UTC.
  const midi = { date: "2026-12-10", startTime: "09:00", endTime: "15:00" };
  const soir = { date: "2026-12-10", startTime: "16:00", endTime: "22:00" };
  const a = (heure: string, shifts = [midi], dernier = "2026-12-10T07:55:00Z") =>
    missedOutShift(shifts, new Date(dernier), new Date(heure));
  it("rappel une heure après, jusqu'à seize heures", () => {
    expect(a("2026-12-10T14:59:59Z")).toBeNull();
    expect(a("2026-12-10T15:00:00Z")).toEqual({ shift: midi, sameEvening: true });
    expect(a("2026-12-10T17:00:00Z")?.sameEvening).toBe(true);
    expect(a("2026-12-10T17:00:01Z")?.sameEvening).toBe(false);
    expect(a("2026-12-11T06:00:00Z")?.shift).toBe(midi);
    expect(a("2026-12-11T06:00:01Z")).toBeNull();
    expect(a("2026-12-10T15:00:00Z", [midi], "2026-12-10T14:00:00Z")).toBeNull();
  });

  it("resté pour le service suivant : pas de rappel tant qu'il dure", () => {
    expect(a("2026-12-10T15:00:00Z", [soir, midi])).toBeNull();
    expect(a("2026-12-10T21:59:59Z", [soir, midi])).toBeNull();
    expect(a("2026-12-10T22:00:00Z", [soir, midi])).toEqual({ shift: midi, sameEvening: false });
  });
});

describe("planning et bulletins", () => {
  it("week-ends de changement d'heure", () => {
    expect(dstWeekendDays("2026-01-01", "2026-12-31")).toEqual([
      "2026-03-28",
      "2026-03-29",
      "2026-10-24",
      "2026-10-25",
    ]);
    expect(dstWeekendDays("2026-03-29", "2026-10-24")).toEqual(["2026-03-29", "2026-10-24"]);
    expect(dstWeekendDays("2026-12-01", "2027-03-28")).toEqual(["2027-03-27", "2027-03-28"]);
  });

  it("un shift changé entre-temps par un collègue est reconnu", () => {
    const actuel = {
      employeeId: "e",
      date: "2026-12-10",
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: 0,
      tag: null,
      note: null,
      color: null,
      meals: 1,
    };
    const vu = shiftVu(actuel);
    expect(shiftEncoreVu(vu, actuel)).toBe(true);
    expect(shiftEncoreVu(vu, { ...actuel, endTime: "16:00" })).toBe(false);
    expect(shiftEncoreVu(vu, { ...actuel, note: "Fermeture" })).toBe(false);
    expect([null, "", "{", "null", "3"].map((x) => shiftEncoreVu(x, actuel))).toEqual(Array(5).fill(true));
    const prevu = plannedVu({ start: "09:00", end: "15:00", breakMinutes: 30 });
    expect(shiftEncoreVu(prevu, actuel)).toBe(false);
    expect(shiftEncoreVu(prevu, { ...actuel, breakMinutes: 30, note: "x" })).toBe(true);
  });

  it("état compact des shifts : rien ne change à la relecture", () => {
    const s = {
      establishmentId: "r",
      id: "1",
      employeeId: "e",
      team: "Salle",
      date: "2026-12-10",
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: 0,
      tag: null,
      note: null,
      color: null,
      meals: 1,
      noShow: false,
      actualStart: null,
      actualEnd: null,
      actualBreakMinutes: null,
      validatedAt: null,
      validatedBy: null,
    };
    const liste = [s, { ...s, id: "2", noShow: true, note: "Extra" }, { ...s, id: "3", validatedBy: "x" }];
    const court = packShiftStates(liste as never);
    expect(court.map((r) => [r.length, r[11]])).toEqual([
      [12, 0],
      [12, 1],
      [17, 0],
    ]);
    expect(unpackShiftStates("r", court)).toEqual(liste);
  });

  it("bulletins : nom reconnu et page qui désigne quelqu'un", () => {
    const c = { firstName: "Camille", lastName: "Durand", birthName: "Petit" } as never;
    expect(nameScore("BULLETIN DE CAMILLE DURAND", c)).toBe(3);
    expect(nameScore("PETIT CAMILLE", c)).toBe(3);
    expect(nameScore("DURAND EMPLOI CAMILLE", c)).toBe(2);
    expect(nameScore("CAMILLE", c)).toBe(0);
    expect(namesSomeone("", "MME A")).toBe(true);
    expect(namesSomeone("1 90 01 75 001 001", "")).toBe(true);
    expect(namesSomeone("1 90 00 75 001 001", "")).toBe(false);
    expect(namesSomeone("total 12", "TOTAL 12")).toBe(false);
  });

  it("somme exacte : chaînes courtes, longues et valeurs absolues", () => {
    const s = new ExactSum().add("0.1").add("0.2").add("-0.05").add("0.00001").addAbs("-1.5");
    expect(s.toDecimal().toFixed()).toBe("1.75001");
    expect(new ExactSum().add("+2.5").addAbs("+1").toDecimal().toFixed()).toBe("3.5");
  });
});
