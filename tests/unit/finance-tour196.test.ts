/** Finance, tour 196 : semaine 53, premier et dernier jour d'un mois, 29 février (C19-510, C19-511). */
import { describe, expect, it } from "vitest";
import { lirePeriode, periodeImpossible } from "@/lib/ialtair/periode";

const lue = (q: string, today: string, futur = false) => {
  const p = lirePeriode(q, today, futur)?.entiere;
  return p && `${p.from} ${p.to}`;
};

describe("semaine 53", () => {
  const S2026 = "2026-12-28 2027-01-03";
  it("sans année : celle de l'année en cours, sinon la dernière qui a existé, sinon la prochaine pour une prévision", () => {
    for (const jour of ["2026-12-24", "2026-12-29", "2027-01-04", "2028-04-10"])
      expect(lue("ca de la semaine 53", jour)).toBe(S2026);
    expect(lue("prevision semaine 53", "2026-05-01", true)).toBe(S2026);
    expect(lue("prevision semaine 53", "2027-05-01", true)).toBe("2032-12-27 2033-01-02");
  });
  it("une année de 52 semaines : dit, au lieu de donner la semaine 1 de l'année suivante", () => {
    const refus = "La semaine 53 n'existe pas en 2025 : cette année-là a 52 semaines.";
    for (const q of ["semaine 53 de 2025", "semaine 53 de l an dernier", "semaines 52 et 53 de 2025"])
      expect(periodeImpossible(`ca de la ${q}`, "2026-12-24")).toBe(refus);
    for (const q of ["semaine 53 de 2026", "semaine 53 de 2020", "semaine 52 de 2025", "semaine 53"])
      expect(periodeImpossible(`ca de la ${q}`, "2026-12-24")).toBeNull();
  });
  it("les autres semaines ne changent pas", () => {
    expect(lue("ca semaine 1", "2026-12-24")).toBe("2025-12-29 2026-01-04");
    expect(lue("prevision semaine 2", "2026-12-24", true)).toBe("2027-01-11 2027-01-17");
    expect(lue("ca semaine 52", "2027-01-02")).toBe("2026-12-21 2026-12-27");
  });
});

it("premier et dernier jour d'un mois : ce jour-là, 29 février compris, et non le mois entier", () => {
  const T = "2028-04-10";
  expect(lue("ca du dernier jour de fevrier", T)).toBe("2028-02-29 2028-02-29");
  expect(lue("ca du dernier jour de fevrier 2027", T)).toBe("2027-02-28 2027-02-28");
  expect(lue("ca du dernier jour du mois dernier", T)).toBe("2028-03-31 2028-03-31");
  expect(lue("ca du premier jour du mois", T)).toBe("2028-04-01 2028-04-01");
  expect(lue("les 3 derniers jours de fevrier", T)).toBe("2028-02-27 2028-02-29");
});
