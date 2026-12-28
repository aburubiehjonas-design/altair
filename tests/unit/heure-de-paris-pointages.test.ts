import { expect, it } from "vitest";
import { parisDate, parisHHMM, serviceDay } from "@/lib/team/clock";

const intl = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris",
  dateStyle: "short",
  timeStyle: "short",
});
const HOUR = 3_600_000;

/** Heure de Paris calculée de deux façons : la nôtre, et celle d'Intl à chaque appel. */
const differences = (from: number, to: number, step: number) => {
  const out: string[] = [];
  for (let t = from; t < to; t += step) {
    const d = new Date(t);
    const ours = `${parisDate(d)} ${parisHHMM(d)}`;
    if (ours !== intl.format(d)) out.push(`${d.toISOString()} : ${ours}`);
  }
  return out;
};

it("minute par minute autour des changements d'heure de 2026 et 2027", () => {
  for (const day of [Date.UTC(2026, 2, 29), Date.UTC(2026, 9, 25), Date.UTC(2027, 2, 28), Date.UTC(2027, 9, 31)])
    expect(differences(day - 3 * HOUR, day + 27 * HOUR, 60_000)).toEqual([]);
});

it("toutes les sept heures de 1912 à 2060, y compris l'heure d'été pendant la guerre", () => {
  expect(differences(Date.UTC(1912, 0, 1), Date.UTC(2060, 0, 1), 7 * HOUR + 13 * 60_000)).toEqual([]);
});

it("la nuit d'un changement d'heure, un pointage avant 5 h compte pour la veille", () => {
  // 4 h 59 puis 5 h à Paris, le 29 mars 2026 (déjà à l'heure d'été).
  expect(serviceDay(new Date("2026-03-29T02:59:00Z"))).toBe("2026-03-28");
  expect(serviceDay(new Date("2026-03-29T03:00:00Z"))).toBe("2026-03-29");
});

it("une date illisible est refusée, jamais remplacée par une heure inventée", () => {
  expect(() => parisDate(new Date(Number.NaN))).toThrow(RangeError);
});
