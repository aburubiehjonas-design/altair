import { describe, expect, it } from "vitest";
import {
  decimalHours,
  mondaysOfMonth,
  payrollSpan,
  splitBeyondContract,
  splitWeek,
  splitWeekAcross,
} from "@/lib/team/payroll";
import { payrollSpan } from "@/lib/team/payroll-span";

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
    // Du premier lundi au dimanche qui suit le dernier, même au-delà du mois.
    expect(payrollSpan("2026-11")).toEqual({ from: "2026-11-02", to: "2026-12-06" });
    expect(payrollSpan("2026-02")).toEqual({ from: "2026-02-02", to: "2026-03-01" });
    expect(decimalHours(450)).toBe("7,50");
    expect(decimalHours(20)).toBe("0,33");
  });
});

describe("paie : heures du contrat à part (audit RH 18/12, RHP-01)", () => {
  const H = 60;
  it("un 39 h qui fait 39 h : rien au-delà du contrat", () => {
    expect(splitWeek(39 * H, 39 * H).ot10).toBe(4 * H);
    expect(splitBeyondContract(39 * H, 39 * H)).toMatchObject({ ot10: 0, ot20: 0, ot50: 0 });
  });
  it("un 39 h qui fait 45 h : 4 h à +20 %, 2 h à +50 % au-delà du contrat", () => {
    expect(splitBeyondContract(45 * H, 39 * H)).toMatchObject({ ot10: 0, ot20: 4 * H, ot50: 2 * H });
  });
  it("un 42 h qui fait 44 h : 1 h à +20 %, 1 h à +50 %", () => {
    expect(splitBeyondContract(44 * H, 42 * H)).toMatchObject({ ot10: 0, ot20: H, ot50: H });
  });
  it("un 35 h et un extra : tout ce qui dépasse 35 h", () => {
    expect(splitBeyondContract(40 * H, 35 * H)).toEqual(splitWeek(40 * H, 35 * H));
    expect(splitBeyondContract(40 * H, null)).toEqual(splitWeek(40 * H, null));
  });
  it("temps partiel : les complémentaires restent au-delà du contrat", () => {
    expect(splitBeyondContract(28 * H, 24 * H)).toEqual(splitWeek(28 * H, 24 * H));
  });
  it("semaine sur deux établissements : même découpage", () => {
    const days = [
      { date: "2026-11-02", establishmentId: "a", minutes: 20 * H },
      { date: "2026-11-03", establishmentId: "b", minutes: 21 * H },
    ];
    const beyond = splitWeekAcross(days, 39 * H, splitBeyondContract);
    expect(beyond.get("a")).toMatchObject({ ot10: 0, ot20: 0, ot50: 0 });
    expect(beyond.get("b")).toMatchObject({ ot10: 0, ot20: 2 * H, ot50: 0 });
  });
});
