import { describe, expect, it } from "vitest";
import { clockChangeNote } from "@/lib/team/heures-murales";
import { plannedMinutes } from "@/lib/team/clock";
import { chooseDayMinutes, dayMinutesAfterMidnight, dayNightMinutes } from "@/lib/team/day-hours";
import { shiftInstants, workedMinutes } from "@/lib/team/planning";

const night = (date?: string) => ({
  date,
  startTime: "18:00",
  endTime: "04:00",
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: null,
});

/** Un service prévu la nuit du changement d'heure dure le temps écoulé, au planning comme en paie (tour 151). */
describe("service prévu la nuit du changement d'heure", () => {
  it.each([
    ["2026-03-28", 540],
    ["2026-10-24", 660],
    ["2027-03-27", 540],
    ["2027-10-30", 660],
    ["2027-01-16", 600],
  ])("%s : %i minutes partout", (date, minutes) => {
    expect(workedMinutes(night(date))).toBe(minutes);
    expect(plannedMinutes(night(date))).toBe(minutes);
    expect(chooseDayMinutes([night(date)], [], { plannedFallback: "any" }).minutes).toBe(minutes);
  });

  it("sans date connue, les heures affichées", () => {
    expect(plannedMinutes(night())).toBe(600);
  });
});

/** Tour 194 : heures de nuit (22 h à 7 h) et heures d'après minuit, prévues ou validées, comme celles d'un pointage. */
describe("heures de nuit d'un service sans pointage, la nuit du changement d'heure", () => {
  it.each([
    ["2027-03-27", 300, 180],
    ["2027-10-30", 420, 300],
    ["2027-01-16", 360, 240],
    // Le dimanche du changement, le service du soir est une nuit ordinaire.
    ["2027-03-28", 360, 240],
  ])("%s : %i minutes de nuit, %i après minuit", (date, dark, late) => {
    for (const s of [night(date), { ...night(date), validatedAt: new Date() }]) {
      const hours = chooseDayMinutes([s], [], { plannedFallback: "any" });
      expect(dayNightMinutes([s], [], hours)).toBe(dark);
      expect(dayMinutesAfterMidnight(date, [s], [], hours)).toBe(late);
    }
  });
});

/** En octobre, 2 h sonne deux fois : un service prévu jusqu'à 2 h ou 2 h 30 finit la première fois. */
describe("service qui finit dans l'heure doublée", () => {
  const until = (endTime: string, date = "2027-10-30") =>
    workedMinutes({ date, startTime: "18:00", endTime, breakMinutes: 0 });
  it("18:00 à 02:00 dure huit heures, à 03:00 dix heures", () => {
    expect([until("01:30"), until("02:00"), until("02:30"), until("03:00")]).toEqual([450, 480, 510, 600]);
    expect(shiftInstants("2027-10-30", "18:00", "02:00").end.toISOString()).toBe("2027-10-31T00:00:00.000Z");
  });
  it("en mars, 18:00 à 02:00 dure toujours huit heures", () => {
    expect([until("02:00", "2027-03-27"), until("03:30", "2027-03-27")]).toEqual([480, 510]);
  });
  it("commencé dans l'heure doublée, il ne finit jamais avant d'avoir commencé", () => {
    const x = shiftInstants("2027-10-31", "02:15", "02:45");
    expect(x.end.getTime() - x.start.getTime()).toBe(30 * 60_000);
  });
});

/** Tour 206 : le salarié lit pourquoi sa nuit compte une heure de moins ou de plus. */
it("le changement d'heure est dit sous le service concerné, et seulement là", () => {
  expect(clockChangeNote("2027-03-27", "18:00", "03:30")).toBe(
    "Passage à l'heure d'été : une heure de moins cette nuit-là",
  );
  expect(clockChangeNote("2027-10-30", "18:00", "03:30")).toBe(
    "Passage à l'heure d'hiver : une heure de plus cette nuit-là",
  );
  // Fini avant le changement : rien à dire, la durée affichée est la bonne.
  expect(clockChangeNote("2027-03-27", "18:00", "01:00")).toBeNull();
  expect(clockChangeNote("2027-10-30", "18:00", "02:00")).toBeNull();
  expect(clockChangeNote("2027-03-28", "09:00", "15:00")).toBe("Heure d'été depuis cette nuit : 2 h est devenu 3 h");
  expect(clockChangeNote("2027-10-31", "18:00", "02:00")).toBe(
    "Heure d'hiver depuis cette nuit : 3 h est redevenu 2 h",
  );
  expect(clockChangeNote("2027-03-21", "18:00", "03:30")).toBeNull();
});
