/** C02-205 : heures de nuit et après minuit recomptées minute par minute, avec les pauses pointées à leur vraie heure. */
import { expect, it } from "vitest";
import { chooseDayMinutes, dayMinutesAfterMidnight, dayNightMinutes, type DayShift } from "@/lib/team/day-hours";

const DAY = "2026-06-10";
/** Minute 0 = minuit (heure de Paris, été) au début de la journée. */
const at = (min: number) => new Date(Date.parse(`${DAY}T00:00:00+02:00`) + min * 60_000);
const ev = (kind: string, min: number) => ({ kind, at: at(min), status: "ok" });
const shift = (startTime: string, endTime: string, breakMinutes: number, validated = false): DayShift => ({
  startTime,
  endTime,
  breakMinutes,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: validated ? new Date("2026-06-12T08:00:00Z") : null,
});
const night = (m: number) => m % 1440 < 420 || m % 1440 >= 1320;

it("une pause pointée à 23 h n'est pas une heure de nuit, une pause à 20 h ne change rien", () => {
  const day = (from: number) => {
    const e = [ev("in", 1080), ev("break_start", from), ev("break_end", from + 30), ev("out", 1560)];
    return dayNightMinutes([], e, chooseDayMinutes([], e, { plannedFallback: "any" }));
  };
  expect(day(23 * 60)).toBe(210);
  expect(day(20 * 60)).toBe(240);
});

it("la pause d'un service de nuit reste retirée quand il y a aussi un service le midi", () => {
  for (const validated of [true, false]) {
    const s = [shift("11:00", "15:00", 0, validated), shift("22:00", "06:00", 45, validated)];
    const h = chooseDayMinutes(s, [], { plannedFallback: "any" });
    expect(h.minutes).toBe(240 + 435);
    expect(dayNightMinutes(s, [], h)).toBe(435);
  }
});

it("400 journées pointées tirées au hasard : mêmes minutes qu'un comptage minute par minute", () => {
  let seed = 20261226;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const e: ReturnType<typeof ev>[] = [];
    let nights = 0,
      after = 0,
      worked = 0,
      t = 300 + pick(700);
    const work = (to: number) => {
      for (; t < to; t++) {
        worked++;
        if (night(t)) nights++;
        if (t >= 1440) after++;
      }
    };
    for (let k = 1 + pick(2); k > 0 && t < 1500; k--) {
      e.push(ev("in", t));
      for (let b = pick(3); b > 0; b--) {
        work(t + 10 + pick(200));
        e.push(ev("break_start", t));
        t += 1 + pick(60);
        e.push(ev("break_end", t));
      }
      work(t + 5 + pick(240));
      e.push(ev("out", t));
      t += 30 + pick(300);
    }
    const h = chooseDayMinutes([], e, { plannedFallback: "any" });
    expect([i, h.minutes, dayNightMinutes([], e, h), dayMinutesAfterMidnight(DAY, [], e, h)]).toEqual([
      i,
      worked,
      nights,
      after,
    ]);
  }
});

it("nuits de changement d'heure : la durée réelle, pas l'heure affichée (C02-209)", () => {
  const count = (day: string, marks: [string, string][]) => {
    const e = marks.map(([kind, iso]) => ({ kind, at: new Date(iso), status: "ok" }));
    const h = chooseDayMinutes([], e, { plannedFallback: "any" });
    return [h.minutes, dayNightMinutes([], e, h), dayMinutesAfterMidnight(day, [], e, h)];
  };
  // Heure d'hiver : 18 h à 4 h font 11 heures, dont 7 de nuit, moins la pause de 1 h à 1 h 30.
  expect(
    count("2026-10-24", [
      ["in", "2026-10-24T18:00:00+02:00"],
      ["break_start", "2026-10-25T01:00:00+02:00"],
      ["break_end", "2026-10-25T01:30:00+02:00"],
      ["out", "2026-10-25T04:00:00+01:00"],
    ]),
  ).toEqual([630, 390, 270]);
  // Pause commencée à 2 h 30 et finie à 2 h 10, dans l'heure doublée : 40 minutes.
  expect(
    count("2026-10-24", [
      ["in", "2026-10-24T20:00:00+02:00"],
      ["break_start", "2026-10-25T02:30:00+02:00"],
      ["break_end", "2026-10-25T02:10:00+01:00"],
      ["out", "2026-10-25T04:00:00+01:00"],
    ]),
  ).toEqual([500, 380, 260]);
  // Heure d'été : 20 h à 5 h font 8 heures.
  expect(
    count("2027-03-27", [
      ["in", "2027-03-27T20:00:00+01:00"],
      ["break_start", "2027-03-27T23:00:00+01:00"],
      ["break_end", "2027-03-27T23:20:00+01:00"],
      ["out", "2027-03-28T05:00:00+02:00"],
    ]),
  ).toEqual([460, 340, 240]);
});

it("nuits de changement d'heure et nuits d'hiver : mêmes minutes qu'un comptage à la minute avec l'heure affichée (C10-087)", () => {
  const paris = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23",
  });
  let seed = 27122026;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (const day of ["2026-03-28", "2026-10-24", "2026-12-26"])
    for (let i = 0; i < 12; i++) {
      const start = Date.parse(`${day}T17:00:00Z`) + pick(300) * 60_000;
      const end = start + (300 + pick(420)) * 60_000;
      let nights = 0,
        after = 0;
      for (let t = start; t < end; t += 60_000) {
        const [date, time] = paris.format(t).split(", ") as [string, string];
        if (time < "07:00" || time >= "22:00") nights++;
        if (date > day) after++;
      }
      const e = [
        { kind: "in", at: new Date(start), status: "ok" },
        { kind: "out", at: new Date(end), status: "ok" },
      ];
      const h = chooseDayMinutes([], e, { plannedFallback: "any" });
      expect(dayNightMinutes([], e, h), `${day} ${start} ${end}`).toBe(nights);
      expect(dayMinutesAfterMidnight(day, [], e, h), `${day} ${start} ${end}`).toBe(after);
    }
});
