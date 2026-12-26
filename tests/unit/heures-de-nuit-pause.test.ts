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
