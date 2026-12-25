import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { AU_MOIS, memeAuMois } from "@/lib/ialtair/au-mois";

/** 24 premiers jours d'un loyer mensuel. */
const part = (loyer: string, jours: number) => Money.of(loyer).amount.times(24).div(jours);
const p = (mois: string) => ({ from: `${mois}-01`, to: `${mois}-24` });

describe("charges au mois sur un mois entamé (C19-182, C19-183)", () => {
  it("le même loyer sur un mois de 31 jours puis de 30 ou 28 jours n'a pas bougé", () => {
    const decembre = Money.of(part("17400", 31).toFixed(2));
    expect(memeAuMois(decembre, p("2026-12"), Money.of(part("17400", 30).toFixed(2)), p("2026-11"))).toBe(true);
    const fevrier = Money.of(part("17400", 28).toFixed(2));
    expect(memeAuMois(fevrier, p("2027-02"), Money.of(part("17400", 31).toFixed(2)), p("2027-01"))).toBe(true);
  });
  it("un loyer vraiment plus haut est vu", () => {
    const apres = Money.of(part("17900", 31).toFixed(2));
    expect(memeAuMois(apres, p("2026-12"), Money.of(part("17400", 30).toFixed(2)), p("2026-11"))).toBe(false);
  });
  it("reconnaît les charges au mois, pas les achats", () => {
    for (const q of ["mon loyer", "mon electricite", "mes charges fixes", "mon assurance"])
      expect(AU_MOIS.test(q)).toBe(true);
    for (const q of ["mes charges", "mes achats", "mes charges variables"]) expect(AU_MOIS.test(q)).toBe(false);
  });
});
