import { describe, expect, it } from "vitest";
import { isDstWeekendDay, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { parisCandidates, parisDate } from "@/lib/team/clock";
import { todayParis } from "@/lib/web/scope";
import { parisHHMM, parisHour } from "@/lib/scheduler-commun";
import { parisIsoWeekday } from "@/lib/scheduler";

// Changements d'heure en France : passage à l'heure d'été le dernier dimanche de mars (2 h → 3 h),
// passage à l'heure d'hiver le dernier dimanche d'octobre (3 h → 2 h). Tout doit suivre sans réglage.
describe("changements d'heure appliqués automatiquement", () => {
  it("reconnaît les week-ends de changement d'heure, toutes années", () => {
    expect(isDstWeekendDay("2027-03-28")).toBe(true); // dimanche, passage à l'été
    expect(isDstWeekendDay("2027-03-27")).toBe(true); // samedi : shift de nuit qui traverse
    expect(isDstWeekendDay("2026-10-25")).toBe(true); // passage à l'hiver
    expect(isDstWeekendDay("2026-10-24")).toBe(true);
    expect(isDstWeekendDay("2031-03-30")).toBe(true);
    expect(isDstWeekendDay("2027-03-21")).toBe(false);
    expect(isDstWeekendDay("2026-12-20")).toBe(false);
  });

  it("un shift de nuit prévu dure 1 h de moins fin mars et 1 h de plus fin octobre", () => {
    const nuit = { startTime: "22:00", endTime: "06:00", breakMinutes: 0 };
    expect(workedMinutes(nuit)).toBe(480); // sans date : heures murales
    expect(workedMinutes({ ...nuit, date: "2027-03-27" })).toBe(420);
    expect(workedMinutes({ ...nuit, date: "2026-10-24" })).toBe(540);
    expect(workedMinutes({ ...nuit, date: "2026-12-19" })).toBe(480);
    // Shift de journée le dimanche du changement : rien ne change.
    expect(workedMinutes({ startTime: "10:00", endTime: "15:00", breakMinutes: 30, date: "2027-03-28" })).toBe(270);
  });

  it("le réel validé et le prévu donnent la même durée la nuit du changement", () => {
    const s = {
      date: "2027-03-27",
      startTime: "22:00",
      endTime: "06:00",
      breakMinutes: 30,
      actualStart: null,
      actualEnd: null,
      actualBreakMinutes: null,
      noShow: false,
      validatedAt: new Date(),
    };
    expect(realWorkedMinutes(s)).toBe(workedMinutes(s));
    expect(workedMinutes(s)).toBe(390);
  });

  it("le jour et l'heure de Paris suivent l'heure d'été et d'hiver", () => {
    // 27/03/2027 23:30 UTC = 28/03 00:30 à Paris (encore l'hiver, UTC+1).
    const avant = new Date("2027-03-27T23:30:00Z");
    expect(todayParis(avant)).toBe("2027-03-28");
    expect(parisDate(avant)).toBe("2027-03-28");
    // 28/03/2027 01:30 UTC = 03:30 à Paris (l'heure d'été a commencé à 01:00 UTC).
    expect(parisHHMM(new Date("2027-03-28T01:30:00Z"))).toBe("03:30");
    expect(parisHour(new Date("2027-03-28T00:59:00Z"))).toBe(1);
    // Été : 21/06 22:30 UTC = 22/06 00:30 à Paris (UTC+2).
    expect(todayParis(new Date("2027-06-21T22:30:00Z"))).toBe("2027-06-22");
    expect(parisIsoWeekday(new Date("2027-06-21T22:30:00Z"))).toBe(2);
    // Hiver : 31/12 23:30 UTC = 01/01 00:30 à Paris (UTC+1).
    expect(todayParis(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    // Retour à l'hiver : 25/10/2026 00:30 et 01:30 UTC affichent tous deux 02:30 à Paris.
    expect(parisHHMM(new Date("2026-10-25T00:30:00Z"))).toBe("02:30");
    expect(parisHHMM(new Date("2026-10-25T01:30:00Z"))).toBe("02:30");
  });

  it("une heure de pointage saisie la nuit du changement donne les bons instants", () => {
    // Passage à l'été : 02:30 n'existe pas ; passage à l'hiver : 02:30 existe deux fois.
    expect(parisCandidates("2027-03-27", "02:30")).toHaveLength(0);
    expect(parisCandidates("2026-10-24", "02:30")).toHaveLength(2);
    expect(parisCandidates("2026-12-19", "02:30")).toHaveLength(1);
  });
});
