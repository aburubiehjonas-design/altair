import { describe, expect, it } from "vitest";
import { computeRc, overtimeRestMinutes } from "@/lib/team/leave";
import { paidLeaveThresholdMinutes, splitBeyondContract, splitWeek, splitWeekAcross } from "@/lib/team/payroll";
import { computePayrollEstimate, premiumMinutePct, type PayrollDayInput } from "@/lib/finance";

// Audit 360° (C02-001) : Cass. soc. 10 septembre 2025, n° 23-14.455 ; valorisation du jour : exemple du BOSS. Données fictives.
const h = (n: number) => Math.round(n * 60);
const cp = (date: string, part = "journee") => ({ date, part });
// Lundi 2 novembre 2026.
const MON = "2026-11-02",
  TUE = "2026-11-03",
  WED = "2026-11-04",
  THU = "2026-11-05",
  FRI = "2026-11-06",
  SAT = "2026-11-07";

describe("congés payés comptés dans le seuil des heures supplémentaires", () => {
  it("exemple du BOSS : 35 h, 3 jours de 8 h et 2 jours de congé de 7 h = 38 h, soit 3 h supplémentaires", () => {
    const leave = paidLeaveThresholdMinutes(h(35), [cp(THU), cp(FRI)], [MON, TUE, WED]);
    expect(leave).toBe(h(14));
    const days = [MON, TUE, WED].map((date) => ({ date, establishmentId: "A", minutes: h(8) }));
    expect(splitWeekAcross(days, h(35), splitWeek, leave).get("A")).toMatchObject({ ot10: h(3), ot20: 0, ot50: 0 });
    // Sans congé, la même semaine de 24 h n'en donne aucune.
    expect(splitWeekAcross(days, h(35)).get("A")).toMatchObject({ ot10: 0, ot20: 0, ot50: 0 });
  });

  it("contrat 39 h : une semaine normale avec un congé garde ses 4 h du contrat, sans heure supplémentaire en plus", () => {
    const leave = paidLeaveThresholdMinutes(h(39), [cp(FRI)], [MON, TUE, WED, THU]);
    expect(leave).toBe(h(7.8));
    const days = [MON, TUE, WED, THU].map((date) => ({ date, establishmentId: "A", minutes: h(7.8) }));
    expect(splitWeekAcross(days, h(39), splitWeek, leave).get("A")).toMatchObject({ ot10: h(4), ot20: 0 });
    expect(splitWeekAcross(days, h(39), splitBeyondContract, leave).get("A")).toMatchObject({ ot10: 0, ot20: 0 });
  });

  it("un congé posé sur un jour de repos n'ajoute rien (5 jours au plus, travaillés compris)", () => {
    const five = [MON, TUE, WED, THU, FRI];
    expect(paidLeaveThresholdMinutes(h(35), [cp(SAT)], five)).toBe(0);
    // Semaine entière en jours ouvrables (lundi à samedi) : 5 jours, pas 6.
    expect(
      paidLeaveThresholdMinutes(
        h(35),
        [...five, SAT].map((d) => cp(d)),
        [],
      ),
    ).toBe(h(35));
    // Des heures faites un jour de congé entier : les heures priment.
    expect(paidLeaveThresholdMinutes(h(35), [cp(MON)], [MON])).toBe(0);
  });

  it("demi-journée de congé : la moitié d'un jour", () => {
    expect(paidLeaveThresholdMinutes(h(35), [cp(FRI, "apres_midi")], [MON, TUE, WED, THU, FRI])).toBe(h(3.5));
  });

  it("temps partiel et extra : non concernés", () => {
    expect(paidLeaveThresholdMinutes(h(24), [cp(FRI)], [MON])).toBe(0);
    expect(paidLeaveThresholdMinutes(null, [cp(FRI)], [MON])).toBe(0);
  });

  it("repos compensateur : même seuil, le congé lui-même n'est jamais crédité", () => {
    expect(overtimeRestMinutes(h(24), h(35), h(14))).toEqual({ overtimeMin: h(3), creditMin: h(3.3) });
    expect(overtimeRestMinutes(0, h(35), h(35))).toEqual({ overtimeMin: 0, creditMin: 0 });
    const rc = computeRc({
      contracts: [{ kind: "cdi", startDate: "2026-01-01", endDate: null, weeklyHours: "35" }],
      weeks: [{ monday: MON, workedMin: h(24), workedDates: [MON, TUE, WED] }],
      absences: [THU, FRI].map((date) => ({ date, kind: "conge_paye", part: "journee" })),
      adjustments: [],
      overtimeAsRest: true,
      today: "2026-11-30",
    });
    expect(rc.acquiredMin).toBe(h(3.3));
  });

  it("masse salariale estimée : la majoration suit, le congé n'est pas payé deux fois", () => {
    expect(premiumMinutePct(h(24), h(35), h(14)).toNumber()).toBe(h(3) * 10);
    const days: PayrollDayInput[] = [MON, TUE, WED].map((date) => ({
      establishmentId: "A",
      employeeId: "eva",
      date,
      minutes: h(8),
      method: "validated",
      rate: "12",
      rateMethod: "hourly",
      contractWeeklyMinutes: h(35),
    }));
    const run = (leaveDays?: { employeeId: string; date: string; part: string }[]) =>
      computePayrollEstimate({
        period: { from: "2026-11-01", to: "2026-11-30" },
        establishmentIds: ["A"],
        days,
        leaveDays,
        versions: [],
        payrollCharges: [],
        notes: [],
        withDetail: false,
        isDemo: false,
        paidLeavePct: "0",
      });
    // 24 h × 12 € = 288 € ; + 3 h × 12 € × 10 % = 3,60 €.
    expect(run().grossHt.value).toBe("288.00");
    const e = run([THU, FRI].map((date) => ({ employeeId: "eva", ...cp(date) })));
    expect(e.grossHt.value).toBe("291.60");
    expect(e.byEstablishment[0]!.overtime).toMatchObject({ ot10: h(3), ot20: 0, ot50: 0 });
  });
});
