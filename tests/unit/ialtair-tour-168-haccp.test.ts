import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { lirePeriode } from "@/lib/ialtair/periode";
import { joursDeDlc } from "@/lib/services/steering/ialtair-achats";

const MERCREDI = "2026-12-30";

describe("IA.LTAIR, tour 168 : les dates limites à venir (C01-618)", () => {
  it.each([
    ["quels produits periment demain", "2026-12-31", "2026-12-31"],
    ["quels produits periment cette semaine", "2026-12-28", "2027-01-03"],
    ["quels produits periment la semaine prochaine", "2027-01-04", "2027-01-10"],
    ["quels produits periment en janvier", "2027-01-01", "2027-01-31"],
    ["quels produits periment avant le 5 janvier", "2026-12-30", "2027-01-04"],
    ["quels produits periment d ici dimanche", "2026-12-30", "2027-01-03"],
  ])("« %s »", (q, from, to) => expect(joursDeDlc(q, MERCREDI)).toEqual({ from, to }));

  it("sans jour demandé : le préavis réglé", () => {
    expect(joursDeDlc("quels produits vont perimer", MERCREDI)).toBeNull();
  });
});

describe("IA.LTAIR, tour 168 : autres façons de le dire (C01-619, C01-620)", () => {
  it.each([
    ["les lots a consommer avant le 5 janvier", "quels produits periment avant le 5 janvier"],
    ["les produits a utiliser cette semaine", "quels produits periment cette semaine"],
    ["les lots a consommer", "quels produits periment"],
    ["les releves de fin decembre", "les temperatures de fin decembre"],
    ["releves debut decembre", "les temperatures de debut decembre"],
  ])("« %s »", (q, clair) => {
    expect(enClair(q, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "les produits a utiliser pour nettoyer la hotte",
    "les produits a utiliser en cuisine",
    "les produits a utiliser",
  ])("« %s » n'est pas une date limite", (q) => expect(enClair(q, true) ?? "").not.toContain("periment"));

  it("« fin décembre » le 30 : du 21 à ce jour, et non tout le mois", () => {
    expect(lirePeriode("les temperatures de fin decembre", MERCREDI)?.period.from).toBe("2026-12-21");
  });
});
