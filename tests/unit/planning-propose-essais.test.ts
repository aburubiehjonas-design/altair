/** Planning proposé : les alertes déjà connues d'une personne ne sont pas recalculées à chaque essai (vitesse, C10-140). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoEmployee } from "@/lib/team/auto-planning";
import { staffPlan } from "@/lib/team/auto-planning-personnes";
import * as planning from "@/lib/team/planning";

const essais = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/team/planning", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/team/planning")>();
  return {
    ...vrai,
    checkEmployeeWeek: (...a: Parameters<typeof vrai.checkEmployeeWeek>) => {
      essais.n++;
      return vrai.checkEmployeeWeek(...a);
    },
  };
});

const LUN = "2026-12-07";
const jours = planning.weekDates(LUN);
const midi = { team: "Salle", startTime: "10:00", endTime: "15:00", breakMinutes: 0, tag: null };
const personne = (checks: planning.WeekCheckOptions): AutoEmployee => ({
  id: "a",
  name: "Alice Fictif",
  team: "Salle",
  contractMinutes: null,
  activeDays: jours,
  checks,
});
const plan = () =>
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
  });
const pose = (date: string) => ({ ...midi, id: date, employeeId: "a", date });

describe("essais du planning proposé", () => {
  beforeEach(() => {
    essais.n = 0;
  });

  it("un seul contrôle par essai une fois le planning de la personne connu", () => {
    const p = plan(),
      e = personne({ birthDate: "1990-01-01" });
    expect(p.canTake(e, jours[0]!, midi)).toBe(true);
    essais.n = 0;
    for (const d of jours.slice(1, 5)) expect(p.canTake(e, d, midi)).toBe(true);
    expect(essais.n).toBe(4);
  });

  it("un shift ajouté est pris en compte à l'essai suivant", () => {
    // 11 semaines à 48 h 30 : la moyenne de 46 h sur 12 semaines laisse 18 h 30 cette semaine.
    const p = plan(),
      e = personne({ birthDate: "1990-01-01", previousWeeksMinutes: Array(11).fill(2910) });
    const pris = jours.filter((d) => {
      const oui = p.canTake(e, d, midi);
      if (oui) p.addToPlan(pose(d));
      return oui;
    });
    expect(pris).toEqual(jours.slice(0, 3));
  });

  it("dix-huit ans en milieu de semaine : les règles du mineur s'arrêtent le jour dit", () => {
    const soir = { ...midi, startTime: "18:00", endTime: "23:00" };
    const e = personne({ birthDate: "2008-12-10" });
    expect(jours.slice(0, 5).map((d) => plan().canTake(e, d, soir))).toEqual([false, false, false, true, true]);
  });
});
