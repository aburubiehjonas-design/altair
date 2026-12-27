import { describe, expect, it } from "vitest";
import { emptyWeek } from "@/lib/google/fiche-edit";
import { hoursDiff } from "@/lib/seo/consistency";
import { openingHours } from "@/lib/seo/rules";

const service = (firstTime: string, lastTime: string, durationMinutes = 90) => ({
  weekdays: [1],
  firstTime,
  lastTime,
  durationMinutes,
});
const slots = (...s: ReturnType<typeof service>[]) => openingHours(s).map((h) => `${h.opens}-${h.closes}`);

describe("horaires publics tirés des services de réservation (C21-231)", () => {
  it("salle et terrasse aux mêmes heures : une seule plage", () => {
    expect(slots(service("12:00", "14:00"), service("12:00", "14:00"))).toEqual(["12:00-15:30"]);
  });
  it("services qui se chevauchent : une plage continue, dans tous les ordres", () => {
    expect(slots(service("15:00", "22:00"), service("12:00", "14:00"))).toEqual(["12:00-23:30"]);
  });
  it("midi et soir séparés restent deux plages", () => {
    expect(slots(service("12:00", "14:00"), service("19:00", "22:00"))).toEqual(["12:00-15:30", "19:00-23:30"]);
  });
  it("une soirée finie après minuit garde sa vraie fin", () => {
    expect(slots(service("12:00", "18:00"), service("19:00", "00:30", 60))).toEqual(["12:00-01:30"]);
    expect(slots(service("19:00", "00:30", 60), service("20:00", "22:00", 60))).toEqual(["19:00-01:30"]);
  });
  it("deux jours différents ne se mélangent jamais", () => {
    expect(openingHours([service("12:00", "14:00"), { ...service("12:00", "14:00"), weekdays: [2] }])).toHaveLength(2);
  });
});

describe("horaires de deux sites comparés (C21-232)", () => {
  const week = (...s: [string, string][]) => ({
    ...emptyWeek(),
    MONDAY: s.map(([open, close]) => ({ open, close })),
  });
  it("la même journée écrite en une ou deux plages n'est pas une différence", () => {
    expect(hoursDiff(week(["12:00", "15:00"], ["15:00", "23:00"]), week(["12:00", "23:00"]))).toEqual([]);
  });
  it("23 h 59 et minuit disent la même chose, 24 h sur 24 aussi", () => {
    expect(hoursDiff(week(["18:00", "23:59"]), week(["18:00", "00:00"]))).toEqual([]);
    expect(hoursDiff(week(["00:00", "00:00"]), week(["00:00", "23:59"]))).toEqual([]);
  });
  it("une vraie différence reste signalée", () => {
    expect(hoursDiff(week(["12:00", "15:00"]), week(["12:00", "14:30"]))).toEqual(["MONDAY"]);
    expect(hoursDiff(week(["19:00", "02:00"]), week(["19:00", "01:00"]))).toEqual(["MONDAY"]);
    expect(hoursDiff(week(["12:00", "15:00"]), emptyWeek())).toEqual(["MONDAY"]);
  });
});
