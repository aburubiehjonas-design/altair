/** Congé payé posé sur un jour férié : signalé dans le planning (audit 360°, C02-011). */
import { describe, expect, it } from "vitest";
import { horsAlphabetLatin } from "@/lib/format/sans-accent";
import { cpDaysBetween } from "@/lib/team/leave";
import { holidaysInLeave, leaveDaysText, leaveHalfDays, leaveHolidayWarning } from "@/lib/team/leave-holidays";

const cp = { kind: "conge_paye", part: "journee", startDate: "2026-12-21", endDate: "2027-01-02" };

describe("jours fériés dans un congé payé", () => {
  it("Noël et le jour de l'an sont comptés, en jours ouvrables", () => {
    expect(holidaysInLeave(cp, "ouvrables", "75").map((h) => h.date)).toEqual(["2026-12-25", "2027-01-01"]);
  });
  it("Alsace-Moselle : le 26 décembre aussi, sauf un samedi compté en jours ouvrés", () => {
    expect(holidaysInLeave(cp, "ouvrables", "67").map((h) => h.date)).toContain("2026-12-26");
    expect(holidaysInLeave(cp, "ouvres", "67").map((h) => h.date)).not.toContain("2026-12-26");
  });
  it("dimanche, demi-journée et autres absences : rien à signaler", () => {
    // Le 1er novembre 2026 tombe un dimanche.
    expect(holidaysInLeave({ ...cp, startDate: "2026-11-01", endDate: "2026-11-01" }, "ouvrables", "75")).toEqual([]);
    expect(holidaysInLeave({ ...cp, part: "matin" }, "ouvrables", "75")).toEqual([]);
    expect(holidaysInLeave({ ...cp, kind: "maladie" }, "ouvrables", "75")).toEqual([]);
  });
  it("le message nomme chaque jour et dit quoi faire", () => {
    expect(leaveHolidayWarning([])).toBe("");
    const one = leaveHolidayWarning([{ date: "2026-12-25", label: "Noël" }]);
    expect(one).toContain("vendredi 25 décembre (Noël) est compté comme un congé");
    expect(one).toContain("« Jour férié chômé »");
    expect(leaveHolidayWarning(holidaysInLeave(cp, "ouvrables", "75"))).toContain(
      "vendredi 25 décembre (Noël) et vendredi 1er janvier",
    );
  });
});

describe("décompte montré au salarié avant sa demande (C02-012)", () => {
  it("est toujours celui du compteur de congés", () => {
    for (const unit of ["ouvrables", "ouvres"] as const)
      for (const part of ["journee", "matin"])
        for (let from = 1; from <= 9; from++)
          for (const endDate of ["2027-01-10", "2027-01-23", `2027-01-0${from}`]) {
            const r = { part, startDate: `2027-01-0${from}`, endDate };
            expect((leaveHalfDays(r, unit) / 2).toFixed(2)).toBe(cpDaysBetween(r, unit));
          }
  });
  it("s'écrit en français", () => {
    expect([0, 1, 2, 3, 4, 12].map(leaveDaysText)).toEqual([
      "0 jour de congés",
      "0,5 jour de congés",
      "1 jour de congés",
      "1,5 jour de congés",
      "2 jours de congés",
      "6 jours de congés",
    ]);
  });
});

describe("noms que les PDF écriraient « ? » (C02-013)", () => {
  it("signale un autre alphabet, jamais un accent", () => {
    for (const n of ["王伟", "Иван Петров", "محمد", "Anna 王"]) expect(horsAlphabetLatin(n)).toBe(true);
    for (const n of ["Łukasz Lefèvre", "Nguyễn Thị", "Jean-Marc O'Neill 2", "Yiğit"])
      expect(horsAlphabetLatin(n)).toBe(false);
  });
});
