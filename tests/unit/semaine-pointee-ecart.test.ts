import { describe, expect, it } from "vitest";
import { type WeekCell, weekGap, weekWorked } from "@/lib/team/clock";

const cell = (day: string, worked: number | null, due: number, plus: Partial<WeekCell> = {}): WeekCell => ({
  day,
  worked,
  due,
  running: false,
  pending: 0,
  ...plus,
});

describe("semaine pointée : écart à ce jour", () => {
  const today = "2026-12-24";
  it("une journée à valider ne compte pas comme huit heures perdues", () => {
    const cells = [cell("2026-12-21", 490, 480), cell("2026-12-22", 0, 480, { pending: 2 })];
    expect(weekWorked(cells)).toBe(490);
    expect(weekGap(cells, today)).toBe(10);
  });
  it("un départ seul à valider ne cache plus toute la semaine", () => {
    const cells = [cell("2026-12-21", 450, 480), cell("2026-12-22", null, 480, { pending: 1 })];
    expect(weekWorked(cells)).toBe(450);
    expect(weekGap(cells, today)).toBe(-30);
  });
  it("un vrai départ oublié laisse le total et l'écart inconnus", () => {
    const cells = [cell("2026-12-21", 480, 480), cell("2026-12-22", null, 480)];
    expect(weekWorked(cells)).toBeNull();
    expect(weekGap(cells, today)).toBeNull();
  });
  it("un shift jamais pointé reste un manque, un shift à venir non", () => {
    expect(weekGap([cell("2026-12-22", 0, 480), cell("2026-12-25", 0, 480)], today)).toBe(-480);
    expect(weekGap([cell("2026-12-25", 0, 480)], today)).toBeNull();
  });
  it("le service en cours et la journée du jour pas encore commencée ne comptent pas", () => {
    expect(weekGap([cell("2026-12-23", 480, 480), cell(today, null, 120, { running: true })], today)).toBe(0);
    expect(weekGap([cell(today, 0, 0)], today)).toBeNull();
  });
});
