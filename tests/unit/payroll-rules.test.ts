import { describe, expect, it } from "vitest";
import { decimalHours, mondaysOfMonth, splitWeek } from "@/lib/team/payroll";

const h = (n: number) => n * 60;

describe("paie : tranches HCR", () => {
  it("temps plein 35 h : majorations par tranche", () => {
    expect(splitWeek(h(35), h(35))).toEqual({ complementary: 0, ot10: 0, ot20: 0, ot50: 0 });
    expect(splitWeek(h(39), h(35))).toEqual({ complementary: 0, ot10: h(4), ot20: 0, ot50: 0 });
    expect(splitWeek(h(45.5), h(39))).toEqual({ complementary: 0, ot10: h(4), ot20: h(4), ot50: h(2.5) });
  });
  it("temps partiel : complémentaires jusqu'à 35 h, puis supplémentaires", () => {
    expect(splitWeek(h(28), h(24))).toEqual({ complementary: h(4), ot10: 0, ot20: 0, ot50: 0 });
    expect(splitWeek(h(37), h(24))).toEqual({ complementary: h(11), ot10: h(2), ot20: 0, ot50: 0 });
    expect(splitWeek(h(20), h(24))).toEqual({ complementary: 0, ot10: 0, ot20: 0, ot50: 0 });
  });
  it("extra (sans durée) : pas d'heures complémentaires", () => {
    expect(splitWeek(h(40), null)).toEqual({ complementary: 0, ot10: h(4), ot20: h(1), ot50: 0 });
  });
  it("semaines du mois et heures décimales", () => {
    expect(mondaysOfMonth("2026-11")).toEqual(["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(mondaysOfMonth("2026-02")).toEqual(["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"]);
    expect(decimalHours(450)).toBe("7,50");
    expect(decimalHours(20)).toBe("0,33");
  });
});
