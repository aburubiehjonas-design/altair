import { expect, it } from "vitest";
import { cpTakenBy } from "@/lib/team/leave";

// Lundi 4 au dimanche 10 janvier 2027.
const week = { startDate: "2027-01-04", endDate: "2027-01-10", part: "journee" };
const taken = (r: typeof week, unit: "ouvrables" | "ouvres", kept: { date: string; part: string }[] = []) =>
  cpTakenBy(r, unit, kept).toString();

it("jours pris au solde par une demande acceptée : le dimanche ne compte pas, le samedi selon le décompte", () => {
  expect(taken(week, "ouvrables")).toBe("6");
  expect(taken(week, "ouvres")).toBe("5");
  expect(taken({ ...week, endDate: week.startDate, part: "matin" }, "ouvrables")).toBe("0.5");
});

it("une absence déjà posée reste, et ne prend rien au solde", () => {
  expect(taken(week, "ouvrables", [{ date: "2027-01-05", part: "journee" }])).toBe("5");
  expect(taken(week, "ouvrables", [{ date: "2027-01-05", part: "matin" }])).toBe("5.5");
  expect(taken(week, "ouvrables", [{ date: "2027-01-10", part: "journee" }])).toBe("6");
});
