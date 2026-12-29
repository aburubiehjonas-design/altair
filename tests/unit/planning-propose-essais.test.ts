/** Planning proposé : les alertes déjà connues d'une personne ne sont pas recalculées à chaque essai (vitesse, C10-140). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { proposePlanning, type AutoEmployee } from "@/lib/team/auto-planning";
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

  it("grande équipe : les règles de chacun ne sont vérifiées que jusqu'au premier qui convient (C10-166)", async () => {
    const equipe = Array.from({ length: 60 }, (_, i) => ({
      ...personne({ birthDate: "1990-01-01", contractMinutes: 35 * 60, partTime: false }),
      id: `p${i}`,
      name: `Personne ${String(i).padStart(2, "0")}`,
      contractMinutes: 35 * 60,
      // Un sur trois a déjà 11 semaines très chargées : ses règles le refusent souvent.
      ...(i % 3 ? {} : { checks: { birthDate: "1990-01-01", previousWeeksMinutes: Array(11).fill(2910) } }),
    }));
    const soir = { ...midi, startTime: "18:00", endTime: "23:30" };
    const input = {
      monday: LUN,
      days: jours.map((date) => ({ date, forecastHt: null, closed: false, labels: [] })),
      targetProductivityHt: null,
      historyRevenueHt: null,
      history: equipe.flatMap((e, i) =>
        jours
          .filter((_, j) => (i + j) % 7 < 5)
          .map((d) => ({ ...(i % 2 ? midi : soir), employeeId: e.id, date: planning.addDays(d, -7) })),
      ),
      historyWeeks: 1,
      employees: equipe,
      existing: [],
      previousDay: [],
      absences: [],
    };
    const r = await proposePlanning(input);
    expect(r.shifts.length).toBeGreaterThan(250);
    // Vérifier chaque règle pour les 60 personnes à chaque service demandait plus de 15 000 contrôles.
    expect(essais.n).toBeLessThan(r.shifts.length * 6);
    // Chaque personne proposée pouvait prendre le service, et un service à pourvoir ne convenait à personne.
    const suivi = staffPlan(input);
    for (const d of jours)
      for (const s of r.shifts.filter((x) => x.date === d)) {
        const p = { ...midi, startTime: s.startTime, endTime: s.endTime };
        const libres = equipe.filter((e) => suivi.canTake(e, d, p)).map((e) => e.id);
        if (s.employeeId) expect(libres).toContain(s.employeeId);
        else expect(libres).toEqual([]);
        suivi.addToPlan({ ...p, id: s.key, employeeId: s.employeeId, date: d });
      }
  });
});
