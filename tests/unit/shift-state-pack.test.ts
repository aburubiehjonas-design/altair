import { describe, expect, it } from "vitest";
import { packShiftStates, unpackShiftStates } from "@/lib/team/shift-state-pack";
import type { ShiftState } from "@/lib/services/team/planning-retablir";

const base: ShiftState = {
  id: "s1",
  establishmentId: "e1",
  employeeId: "p1",
  team: "Cuisine",
  date: "2026-12-21",
  startTime: "10:00",
  endTime: "15:00",
  breakMinutes: 0,
  tag: null,
  note: null,
  color: null,
  meals: 0,
  noShow: false,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  validatedAt: null,
  validatedBy: null,
};

describe("état compact des shifts pour « Annuler » (audit vitesse 21/12)", () => {
  it("retrouve exactement les mêmes objets", () => {
    const full: ShiftState = {
      ...base,
      id: "s2",
      employeeId: null,
      tag: "Ouverture",
      note: "clé",
      color: "#f00",
      meals: 2,
      noShow: true,
      actualStart: "10:05",
      actualEnd: "15:10",
      actualBreakMinutes: 15,
      validatedAt: "2026-12-21T16:00:00.000Z",
      validatedBy: "u1",
    };
    const packed = packShiftStates([base, full]);
    expect(unpackShiftStates("e1", packed)).toEqual([base, full]);
  });

  it("est nettement plus court que les objets complets", () => {
    const list = Array.from({ length: 50 }, (_, i) => ({ ...base, id: `id-${i}` }));
    expect(JSON.stringify(packShiftStates(list)).length).toBeLessThan(JSON.stringify(list).length / 2);
  });
});
