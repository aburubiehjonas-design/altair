/** Qui peut encore prendre un shift dans le planning proposé : chaque limite, à la minute près (tour 161). */
import { describe, expect, it } from "vitest";
import type { AutoPlanningInput } from "@/lib/team/auto-planning";
import { staffPlan } from "@/lib/team/auto-planning-personnes";
import { weekDates, type PlannedShift } from "@/lib/team/planning";

const LUN = "2026-12-07",
  MAR = "2026-12-08";
const jours = weekDates(LUN);
let n = 0;
const pose = (date: string, startTime: string, endTime: string, team = "Salle"): PlannedShift => ({
  id: `s${n++}`,
  employeeId: "a",
  team,
  date,
  startTime,
  endTime,
  breakMinutes: 0,
});
const personne = (team = "Salle", activeDays = jours) => ({
  id: "a",
  name: "Alice Fictif",
  team,
  contractMinutes: null,
  activeDays,
});
const plan = (over: Partial<AutoPlanningInput>) =>
  staffPlan({
    monday: LUN,
    days: [],
    targetProductivityHt: null,
    historyRevenueHt: null,
    history: [],
    historyWeeks: 8,
    employees: [],
    existing: [],
    previousDay: [],
    absences: [],
    ...over,
  });
const peut = (existing: PlannedShift[], date: string, startTime: string, endTime: string, team = "Salle") =>
  plan({ existing }).canTake(personne(team), date, { team, startTime, endTime, breakMinutes: 0, tag: null });

describe("limites d'une journée", () => {
  it("jour hors contrat ou absence du jour : jamais proposé ; l'absence d'un autre non plus ne bloque pas", () => {
    const p = { team: "Salle", startTime: "10:00", endTime: "15:00", breakMinutes: 0, tag: null };
    expect(plan({}).canTake(personne("Salle", [MAR]), LUN, p)).toBe(false);
    const absent = (employeeId: string, date: string) =>
      plan({ absences: [{ employeeId, date, kind: "cp", part: "journee" }] }).canTake(personne(), LUN, p);
    expect([absent("a", LUN), absent("a", MAR), absent("b", LUN)]).toEqual([false, true, true]);
  });

  it("deux services peuvent se toucher, pas se chevaucher", () => {
    const midi = [pose(LUN, "10:00", "15:00")];
    expect(peut(midi, LUN, "15:00", "18:00")).toBe(true);
    expect(peut(midi, LUN, "14:59", "18:00")).toBe(false);
    expect(peut(midi, LUN, "08:00", "10:00")).toBe(true);
    expect(peut(midi, LUN, "08:00", "10:01")).toBe(false);
  });

  it("coupure : 13 h du premier début à la dernière fin, dans les deux sens", () => {
    expect(peut([pose(LUN, "08:00", "12:00")], LUN, "17:00", "21:00")).toBe(true);
    expect(peut([pose(LUN, "08:00", "12:00")], LUN, "17:00", "21:01")).toBe(false);
    expect(peut([pose(LUN, "17:00", "21:00")], LUN, "07:59", "12:00")).toBe(false);
  });

  it("durée du jour : 11 h 30 en salle, 11 h en cuisine", () => {
    const matin = (team: string) => [pose(LUN, "10:00", "16:00", team)];
    expect(peut(matin("Salle"), LUN, "17:00", "22:30")).toBe(true);
    expect(peut(matin("Salle"), LUN, "17:00", "22:31")).toBe(false);
    expect(peut(matin("Cuisine"), LUN, "17:00", "22:00", "Cuisine")).toBe(true);
    expect(peut(matin("Cuisine"), LUN, "17:00", "22:01", "Cuisine")).toBe(false);
  });
});

describe("limites d'une semaine", () => {
  it("11 h de repos avec la veille et avec le lendemain, semaines voisines comprises", () => {
    expect(peut([pose(LUN, "16:00", "23:00")], MAR, "10:00", "15:00")).toBe(true);
    expect(peut([pose(LUN, "16:00", "23:00")], MAR, "09:59", "15:00")).toBe(false);
    expect(peut([pose(MAR, "10:00", "15:00")], LUN, "16:00", "23:00")).toBe(true);
    expect(peut([pose(MAR, "10:00", "15:00")], LUN, "16:00", "23:01")).toBe(false);
    const p = { team: "Salle", startTime: "09:59", endTime: "15:00", breakMinutes: 0, tag: null };
    expect(plan({ previousDay: [pose("2026-12-06", "16:00", "23:00")] }).canTake(personne(), LUN, p)).toBe(false);
    const soir = { ...p, startTime: "16:00", endTime: "23:01" };
    expect(plan({ nextDay: [pose("2026-12-14", "10:00", "15:00")] }).canTake(personne(), "2026-12-13", soir)).toBe(
      false,
    );
    expect(plan({ elsewhere: [pose(LUN, "09:00", "11:00")] }).canTake(personne(), LUN, p)).toBe(false);
  });

  it("48 h dans la semaine, veille du lundi non comptée", () => {
    const quatre = jours.slice(0, 4).map((d) => pose(d, "10:00", "20:00"));
    expect(peut(quatre, jours[4]!, "10:00", "18:00")).toBe(true);
    expect(peut(quatre, jours[4]!, "10:00", "18:01")).toBe(false);
    const p = plan({ existing: quatre, previousDay: [pose("2026-12-06", "10:00", "20:00")] });
    expect(p.minutesOf("a")).toBe(2400);
    expect(p.minutesOf("a", LUN)).toBe(600);
    expect(p.minutesOf("b")).toBe(0);
    expect(p.planOf("a")).toHaveLength(5);
  });

  it("cinq jours au plus ; un second service un jour déjà travaillé reste possible", () => {
    const cinq = jours.slice(0, 5).map((d) => pose(d, "10:00", "14:00"));
    expect(peut(cinq.slice(1), jours[5]!, "10:00", "14:00")).toBe(true);
    expect(peut(cinq, jours[5]!, "10:00", "14:00")).toBe(false);
    expect(peut(cinq, jours[4]!, "18:00", "22:00")).toBe(true);
  });

  it("un shift ajouté compte aussitôt, même pour une personne sans planning", () => {
    const p = plan({});
    p.addToPlan(pose(LUN, "10:00", "15:00"));
    p.addToPlan(pose(MAR, "10:00", "15:00"));
    expect(p.minutesOf("a")).toBe(600);
  });
});

describe("titre de travail et règles propres à la personne", () => {
  const p = { team: "Salle", startTime: "10:00", endTime: "15:00", breakMinutes: 0, tag: null };
  const avec = (
    checks: NonNullable<AutoPlanningInput["employees"][number]["checks"]>,
    date: string,
    existing = [] as PlannedShift[],
  ) => plan({ existing }).canTake({ ...personne(), checks }, date, p);

  it("titre qui expire le mardi : proposé jusqu'au mardi, plus le mercredi", () => {
    const checks = { workPermitExpiry: MAR };
    expect(jours.slice(0, 4).map((d) => avec(checks, d))).toEqual([true, true, false, false]);
  });

  it("titre pas encore reçu : aucun jour proposé, même si un service a déjà été posé à la main", () => {
    expect(avec({ workPermitExpiry: "" }, LUN)).toBe(false);
    expect(avec({ workPermitExpiry: "" }, MAR, [pose(LUN, "10:00", "15:00")])).toBe(false);
  });

  it("un service déjà posé après l'expiration n'empêche pas de proposer un jour encore couvert", () => {
    expect(avec({ workPermitExpiry: MAR }, LUN, [pose(jours[4]!, "10:00", "15:00")])).toBe(true);
  });

  it("aucun titre demandé : rien ne bloque", () => {
    expect(avec({ workPermitExpiry: null }, LUN)).toBe(true);
  });
});
