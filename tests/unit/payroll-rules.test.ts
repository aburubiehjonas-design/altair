import { describe, expect, it } from "vitest";
import { decimalHours, mondaysOfMonth, splitWeek, splitWeekAcross } from "@/lib/team/payroll";

const h = (n: number) => n * 60;

describe("paie : tranches HCR", () => {
  it("temps plein 35 h : majorations par tranche", () => {
    expect(splitWeek(h(35), h(35))).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 });
    expect(splitWeek(h(39), h(35))).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: h(4), ot20: 0, ot50: 0 });
    expect(splitWeek(h(45.5), h(39))).toEqual({
      complementary: 0,
      comp10: 0,
      comp25: 0,
      ot10: h(4),
      ot20: h(4),
      ot50: h(2.5),
    });
  });
  it("temps partiel : complémentaires jusqu'à 35 h, puis supplémentaires", () => {
    expect(splitWeek(h(28), h(24))).toEqual({
      complementary: h(4),
      comp10: 144,
      comp25: 96,
      ot10: 0,
      ot20: 0,
      ot50: 0,
    });
    expect(splitWeek(h(37), h(24))).toEqual({
      complementary: h(11),
      comp10: 144,
      comp25: 516,
      ot10: h(2),
      ot20: 0,
      ot50: 0,
    });
    expect(splitWeek(h(20), h(24))).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 });
  });
  it("FIN-012 : semaine répartie entre établissements de la même société, heures majorées au jour où elles tombent", () => {
    // 20 h en A (lundi, mardi) puis 25 h en B (mercredi à vendredi), contrat 35 h : les 10 h au-delà de 35 h sont en B.
    const parts = splitWeekAcross(
      [
        { date: "2026-11-02", establishmentId: "A", minutes: h(10) },
        { date: "2026-11-03", establishmentId: "A", minutes: h(10) },
        { date: "2026-11-04", establishmentId: "B", minutes: h(9) },
        { date: "2026-11-05", establishmentId: "B", minutes: h(8) },
        { date: "2026-11-06", establishmentId: "B", minutes: h(8) },
      ],
      h(35),
    );
    expect(parts.get("A")).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 });
    expect(parts.get("B")).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: h(4), ot20: h(4), ot50: h(2) });
    // Temps partiel 24 h : le cumul franchit le contrat dans B, ventilé 10 % puis 25 %.
    // Même jour dans deux établissements : la part majorée du jour est partagée au prorata (jamais selon l'ordre des identifiants).
    const same = splitWeekAcross(
      [
        { date: "2026-11-02", establishmentId: "Z", minutes: h(30) },
        { date: "2026-11-03", establishmentId: "Z", minutes: h(3) },
        { date: "2026-11-03", establishmentId: "A", minutes: h(6) },
      ],
      h(35),
    );
    // Mardi : 9 h dont 4 h au-delà de 35 h (+10 %) ; Z 3 h, A 6 h → A 2 h 40, Z 1 h 20.
    expect(same.get("A")).toMatchObject({ ot10: 160 });
    expect(same.get("Z")).toMatchObject({ ot10: 80 });
    const pt = splitWeekAcross(
      [
        { date: "2026-11-02", establishmentId: "A", minutes: h(20) },
        { date: "2026-11-03", establishmentId: "B", minutes: h(8) },
      ],
      h(24),
    );
    expect(pt.get("B")).toMatchObject({ complementary: h(4), comp10: 144, comp25: 96 });
  });
  it("extra (sans durée) : pas d'heures complémentaires", () => {
    expect(splitWeek(h(40), null)).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: h(4), ot20: h(1), ot50: 0 });
  });
  it("semaines du mois et heures décimales", () => {
    expect(mondaysOfMonth("2026-11")).toEqual(["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(mondaysOfMonth("2026-02")).toEqual(["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"]);
    expect(decimalHours(450)).toBe("7,50");
    expect(decimalHours(20)).toBe("0,33");
  });
});
