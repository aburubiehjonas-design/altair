import { expect, it } from "vitest";
import { chooseDayMinutes, dayMeals } from "@/lib/team/day-hours";

/** C02-151 : les repas partent à la paie avec les heures retenues, validées ou non. */
const shift = (o: { meals?: number; validated?: boolean; noShow?: boolean; startTime?: string; endTime?: string }) => ({
  startTime: o.startTime ?? "10:00",
  endTime: o.endTime ?? "15:00",
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: !!o.noShow,
  validatedAt: o.validated || o.noShow ? new Date("2026-06-02T08:00:00Z") : null,
  meals: o.meals ?? 0,
});
const punch = (kind: string, at: string, mealTaken: boolean | null = null, status = "ok") => ({
  kind,
  at: new Date(`2026-06-01T${at}:00Z`),
  status,
  mealTaken,
});
type S = ReturnType<typeof shift>;
type P = ReturnType<typeof punch>;
const repas = (shifts: S[], events: P[] = []) =>
  dayMeals(shifts, events, chooseDayMinutes(shifts, events, { plannedFallback: "any" }));

it("journée validée : les repas validés, rien si non venu", () => {
  expect(repas([shift({ meals: 1, validated: true })], [punch("in", "08:00"), punch("out", "13:00", true)])).toBe(1);
  expect(repas([shift({ meals: 0, validated: true })], [punch("in", "08:00"), punch("out", "13:00", true)])).toBe(0);
  expect(repas([shift({ meals: 2, noShow: true })])).toBe(0);
});

it("journée pointée sans validation : repas prévus, et repas coché au départ", () => {
  const day = [punch("in", "08:00"), punch("out", "13:00", true)];
  expect(repas([shift({})], day)).toBe(1);
  expect(repas([shift({ meals: 2 })], day)).toBe(2);
  expect(repas([shift({ meals: 1 })], [punch("in", "08:00"), punch("out", "13:00")])).toBe(1);
  expect(repas([], day)).toBe(1);
  // Midi et soir : un repas coché à chaque départ.
  expect(repas([], [...day, punch("in", "16:00"), punch("out", "21:00", true)])).toBe(2);
});

it("pas d'heures, pas de repas ; un pointage à valider ne compte pas", () => {
  expect(repas([], [punch("in", "08:00")])).toBe(0);
  expect(repas([], [punch("in", "08:00", null, "a_valider"), punch("out", "13:00", true, "a_valider")])).toBe(0);
  expect(repas([shift({ meals: 1 })])).toBe(1);
});
