import { describe, expect, it } from "vitest";
import { proposePlanning, type AutoPlanningInput, type HistoryShift } from "@/lib/team/auto-planning";
import { revenueBasis } from "@/lib/team/auto-planning-habitudes";
import { checkEmployeeWeek, weekDates, workedMinutes } from "@/lib/team/planning";

const MONDAY = "2026-12-07";
const plus = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 8 semaines d'historique : chaque jour du mardi au samedi, 2 serveurs midi (11–15) et 1 cuisinier (10–15, pause 30). */
function history(): HistoryShift[] {
  const out: HistoryShift[] = [];
  for (let w = 1; w <= 8; w++) {
    const monday = plus(MONDAY, -7 * w);
    for (let i = 1; i <= 5; i++) {
      const date = plus(monday, i);
      out.push({
        employeeId: "s1",
        team: "Salle",
        date,
        startTime: "11:00",
        endTime: "15:00",
        breakMinutes: 0,
        tag: "Midi",
      });
      out.push({
        employeeId: "s2",
        team: "Salle",
        date,
        startTime: "11:00",
        endTime: "15:00",
        breakMinutes: 0,
        tag: "Midi",
      });
      out.push({
        employeeId: "c1",
        team: "Cuisine",
        date,
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 30,
        tag: "Midi",
      });
    }
  }
  return out;
}

const base = (over: Partial<AutoPlanningInput> = {}): AutoPlanningInput => {
  const days = weekDates(MONDAY);
  return {
    monday: MONDAY,
    // 12 h 30 nécessaires par jour à 100 € / h → 1 250 € de CA.
    days: days.map((d, i) => ({ date: d, forecastHt: i >= 1 && i <= 5 ? "1250" : null, closed: false, labels: [] })),
    targetProductivityHt: "100",
    historyRevenueHt: null,
    history: history(),
    historyWeeks: 8,
    employees: [
      { id: "s1", name: "Alice Salle", team: "Salle", contractMinutes: 35 * 60, activeDays: days },
      { id: "s2", name: "Bruno Salle", team: "Salle", contractMinutes: 20 * 60, activeDays: days },
      { id: "s3", name: "Chloé Salle", team: "Salle", contractMinutes: 35 * 60, activeDays: days },
      { id: "c1", name: "Denis Cuisine", team: "Cuisine", contractMinutes: 39 * 60, activeDays: days },
    ],
    existing: [],
    previousDay: [],
    absences: [],
    ...over,
  };
};

describe("planning proposé (TEAM-AUTO-001)", () => {
  it("reprend la forme habituelle quand la prévision égale les heures habituelles", async () => {
    const r = await proposePlanning(base());
    expect(r.productivity).toEqual({ value: "100.00", source: "parametre" });
    const tue = r.days[1]!;
    expect(tue.usualMinutes).toBe(12 * 60 + 30);
    expect(tue.neededMinutes).toBe(12 * 60 + 30);
    expect(r.shifts.filter((s) => s.date === tue.date)).toHaveLength(3);
    // Lundi et dimanche : aucun shift habituel.
    expect(r.days[0]!.note).toMatch(/Aucun shift habituel/);
    // Habitudes respectées : Alice et Bruno au midi, Denis en cuisine.
    expect(
      r.shifts
        .filter((s) => s.date === tue.date)
        .map((s) => s.employeeId)
        .sort(),
    ).toEqual(["c1", "s1", "s2"]);
  });

  it("ajoute du monde quand le CA prévu monte (vacances, événement) et respecte les contrats", async () => {
    const r = await proposePlanning(
      base({
        days: weekDates(MONDAY).map((d, i) => ({
          date: d,
          forecastHt: i === 5 ? "2050" : i >= 1 && i <= 4 ? "1250" : null,
          closed: false,
          labels: i === 5 ? ["Marché de Noël"] : [],
        })),
      }),
    );
    const sat = r.shifts.filter((s) => s.date === plus(MONDAY, 5));
    // 20 h 30 nécessaires : 2 serveurs de plus que d'habitude (2 × 4 h) environ.
    expect(sat.length).toBeGreaterThan(3);
    expect(r.days[5]!.labels).toEqual(["Marché de Noël"]);
    // Bruno (20 h) n'est pas poussé au-delà de son contrat tant qu'une collègue a des heures disponibles.
    const minutes = (id: string) =>
      r.shifts.filter((s) => s.employeeId === id).reduce((n, s) => n + workedMinutes(s), 0);
    expect(minutes("s2")).toBeLessThanOrEqual(20 * 60);
    // Aucune alerte HCR bloquante.
    const plan = r.shifts.map((s, i) => ({ ...s, id: String(i) }));
    for (const e of ["s1", "s2", "s3", "c1"])
      expect(
        checkEmployeeWeek(e, e.startsWith("c") ? "Cuisine" : "Salle", MONDAY, plan, []).filter(
          (a) => a.level === "danger",
        ),
      ).toEqual([]);
  });

  it("jour fermé, shifts déjà posés, absence : rien en double, personne d'absent", async () => {
    const tue = plus(MONDAY, 1),
      wed = plus(MONDAY, 2);
    const r = await proposePlanning(
      base({
        days: weekDates(MONDAY).map((d, i) => ({
          date: d,
          forecastHt: i >= 1 && i <= 5 ? "1250" : null,
          closed: d === wed,
          labels: [],
        })),
        existing: [
          {
            id: "x",
            employeeId: "c1",
            team: "Cuisine",
            date: tue,
            startTime: "10:00",
            endTime: "15:00",
            breakMinutes: 30,
          },
        ],
        absences: [{ employeeId: "s1", date: tue, kind: "conge_paye", part: "journee" }],
      }),
    );
    const tueShifts = r.shifts.filter((s) => s.date === tue);
    expect(tueShifts.some((s) => s.team === "Cuisine")).toBe(false);
    expect(tueShifts.some((s) => s.employeeId === "s1")).toBe(false);
    expect(tueShifts.filter((s) => s.team === "Salle")).toHaveLength(2);
    expect(r.shifts.some((s) => s.date === wed)).toBe(false);
    expect(r.days[2]!.note).toMatch(/fermé/);
  });

  it("personne de disponible : shift à pourvoir ; sans prévision : heures habituelles", async () => {
    const r = await proposePlanning(
      base({
        targetProductivityHt: null,
        days: weekDates(MONDAY).map((d) => ({ date: d, forecastHt: null, closed: false, labels: [] })),
        employees: [
          { id: "s1", name: "Alice Salle", team: "Salle", contractMinutes: 35 * 60, activeDays: weekDates(MONDAY) },
        ],
      }),
    );
    expect(r.productivity.source).toBe("inconnue");
    expect(r.days[1]!.neededMinutes).toBe(r.days[1]!.usualMinutes);
    expect(r.unassigned).toBeGreaterThan(0);
    expect(r.shifts.find((s) => !s.employeeId)!.reason).toMatch(/personne/);
    // Alice ne travaille jamais plus de 5 jours.
    expect(new Set(r.shifts.filter((s) => s.employeeId === "s1").map((s) => s.date)).size).toBeLessThanOrEqual(5);
  });

  it("productivité habituelle depuis les ventes et le planning passés", async () => {
    const r = await proposePlanning(base({ targetProductivityHt: null, historyRevenueHt: String(8 * 5 * 1250) }));
    expect(r.productivity).toEqual({ value: "100.00", source: "habituelle" });
  });

  it("les heures faites dans un autre restaurant ne couvrent pas le besoin d'ici (C02-024)", async () => {
    const tue = plus(MONDAY, 1);
    const away = { id: "o", employeeId: "s1", team: "Salle", date: tue, startTime: "11:00", endTime: "19:00" };
    const r = await proposePlanning(base({ elsewhere: [{ ...away, breakMinutes: 0 }] }));
    expect(r.days[1]!.existingMinutes).toBe(0);
    const here = r.shifts.filter((s) => s.date === tue);
    expect(here).toHaveLength(3);
    expect(here.some((s) => s.employeeId === "s1")).toBe(false);
  });

  it("11 h de repos avant le lundi suivant (C02-024)", async () => {
    const sun = plus(MONDAY, 6);
    const night = Array.from({ length: 8 }, (_, w) => ({
      employeeId: "s1",
      team: "Salle",
      date: plus(sun, -7 * (w + 1)),
      startTime: "18:00",
      endTime: "23:30",
      breakMinutes: 0,
      tag: null,
    }));
    const only = base().employees.filter((e) => e.id === "s1");
    const next = { id: "n", employeeId: "s1", team: "Salle", date: plus(MONDAY, 7), breakMinutes: 0 };
    const who = async (startTime: string) =>
      (
        await proposePlanning(
          base({
            history: night,
            employees: only,
            nextDay: [{ ...next, startTime, endTime: "15:00" }],
          }),
        )
      ).shifts.find((s) => s.date === sun)!.employeeId;
    expect(await who("09:00")).toBeNull();
    expect(await who("11:00")).toBe("s1");
  });

  it("personne n'est proposé contre ses propres règles : disponibilités, âge, titre, temps partiel (C02-025)", async () => {
    const tue = plus(MONDAY, 1);
    const withChecks = (checks: NonNullable<AutoPlanningInput["employees"][number]["checks"]>) =>
      proposePlanning(base({ employees: base().employees.map((e) => (e.id === "s1" ? { ...e, checks } : e)) }));
    const days = (r: Awaited<ReturnType<typeof proposePlanning>>) =>
      r.shifts.filter((s) => s.employeeId === "s1").map((s) => s.date);
    expect(days(await withChecks({}))).toContain(tue);
    const slot = (status: string, fromTime: string | null, toTime: string | null) => ({
      availability: [{ weekday: 2, status, fromTime, toTime }],
    });
    expect(days(await withChecks(slot("indisponible", null, null)))).not.toContain(tue);
    expect(days(await withChecks(slot("indisponible", null, null)))).toContain(plus(MONDAY, 2));
    expect(days(await withChecks(slot("partiel", "17:00", "23:00")))).not.toContain(tue);
    expect(days(await withChecks(slot("partiel", "10:00", "16:00")))).toContain(tue);
    // Titre valable jusqu'au mercredi : rien après.
    expect(days(await withChecks({ workPermitExpiry: plus(MONDAY, 2) })).every((d) => d <= plus(MONDAY, 2))).toBe(true);
    expect(days(await withChecks({ workPermitExpiry: "" }))).toEqual([]);
    // 17 ans : deux jours de repos d'affilée et 35 h au plus, aucune alerte.
    const birthDate = "2009-06-01";
    const minor = await withChecks({ birthDate });
    const plan = minor.shifts.map((s) => ({ ...s, id: s.key }));
    expect(checkEmployeeWeek("s1", "Salle", MONDAY, plan, [], { birthDate })).toEqual([]);
    // Temps partiel de 10 h : jamais plus du dixième en plus.
    const part = await proposePlanning(
      base({
        employees: [
          { ...base().employees[0]!, contractMinutes: 600, checks: { partTime: true, contractMinutes: 600 } },
        ],
      }),
    );
    const minutes = part.shifts.filter((s) => s.employeeId).reduce((n, s) => n + workedMinutes(s), 0);
    expect(minutes).toBe(8 * 60);
  });

  it("coupure : jamais plus de 13 h entre le début et la fin de la journée (C12-202)", async () => {
    const tue = plus(MONDAY, 1);
    const habit = (startTime: string, endTime: string) =>
      Array.from({ length: 8 }, (_, w) => ({
        employeeId: "s1",
        team: "Salle",
        date: plus(tue, -7 * (w + 1)),
        startTime,
        endTime,
        breakMinutes: 0,
        tag: null,
      }));
    const who = async (evening: string) => {
      const r = await proposePlanning(
        base({
          targetProductivityHt: null,
          history: [...habit("08:00", "12:00"), ...habit(evening, "23:30")],
          employees: base().employees.filter((e) => e.id === "s1"),
        }),
      );
      const plan = r.shifts.map((s) => ({ ...s, id: s.key }));
      expect(checkEmployeeWeek("s1", "Salle", MONDAY, plan, []).filter((a) => a.rule === "amplitude")).toEqual([]);
      return r.shifts.map((s) => s.employeeId);
    };
    expect(await who("19:00")).toEqual(["s1", null]);
  });

  it("coupure de 13 h tout juste : proposée", async () => {
    const tue = plus(MONDAY, 1);
    const day = (startTime: string, endTime: string) =>
      Array.from({ length: 8 }, (_, w) => ({
        ...{ employeeId: "s1", team: "Salle", breakMinutes: 0, tag: null },
        date: plus(tue, -7 * (w + 1)),
        startTime,
        endTime,
      }));
    const r = await proposePlanning(
      base({
        targetProductivityHt: null,
        history: [...day("10:00", "14:00"), ...day("19:00", "23:00")],
        employees: base().employees.filter((e) => e.id === "s1"),
      }),
    );
    expect(r.shifts.map((s) => s.employeeId)).toEqual(["s1", "s1"]);
  });

  it("ventes et heures des mêmes semaines, jusqu'à la dernière vente reçue (C12-203)", () => {
    const week = (w: number) => plus(MONDAY, -7 * w);
    const shift = (date: string) => ({ date, startTime: "10:00", endTime: "15:00", breakMinutes: 0 });
    const eight = new Map([1, 2, 3, 4, 5, 6, 7, 8].map((w) => [week(w), "1000.10"]));
    // Quatre semaines de planning, huit de ventes : quatre de chaque.
    expect(
      revenueBasis(
        [1, 2, 3, 4].map((w) => shift(week(w))),
        eight,
        4,
      ),
    ).toEqual({ revenueHt: "4000.40", minutes: 1200 });
    expect(
      revenueBasis(
        [1, 2, 3].map((w) => shift(week(w))),
        eight,
        4,
      ),
    ).toBeNull();
    // Le lendemain de la dernière vente reçue ne compte pas.
    expect(
      revenueBasis([1, 2, 3, 4].map((w) => shift(week(w))).concat(shift(plus(week(1), 1))), eight, 4)!.minutes,
    ).toBe(1200);
    expect(revenueBasis([shift(week(1))], new Map(), 1)).toBeNull();
  });

  it("dit pourquoi cette personne, et pourquoi rien (C12-206)", async () => {
    const alone = (contractMinutes: number | null) =>
      proposePlanning(base({ employees: [{ ...base().employees[2]!, contractMinutes }] }));
    expect((await alone(null)).shifts.find((s) => s.employeeId)!.reason).toMatch(/sans heures de contrat connues/);
    expect((await alone(60)).shifts.find((s) => s.employeeId)!.reason).toMatch(/au-delà de son contrat/);
    const none = await proposePlanning(
      base({ days: weekDates(MONDAY).map((date) => ({ date, forecastHt: "0", closed: false, labels: [] })) }),
    );
    expect(none.days[1]!.note).toMatch(/Aucune vente prévue/);
  });

  it("120 salariés : le site répond aux autres personnes pendant la proposition (C13-209)", async () => {
    const days = weekDates(MONDAY);
    const employees = Array.from({ length: 120 }, (_, i) => ({
      id: `e${i}`,
      name: `Personne ${i}`,
      team: "Salle",
      contractMinutes: 35 * 60,
      activeDays: days,
      checks: { birthDate: "1990-01-01" },
    }));
    const past = employees.flatMap((e) =>
      [1, 2, 3, 4, 5].map((n) => ({
        employeeId: e.id,
        team: "Salle",
        date: plus(MONDAY, n - 7),
        startTime: "11:00",
        endTime: "15:00",
        breakMinutes: 0,
        tag: "Midi",
      })),
    );
    let tours = 0;
    let fini = false;
    const compter = () => {
      tours++;
      if (!fini) setImmediate(compter);
    };
    setImmediate(compter);
    const r = await proposePlanning(
      base({
        days: days.map((date) => ({ date, forecastHt: null, closed: false, labels: [] })),
        targetProductivityHt: null,
        history: past,
        historyWeeks: 1,
        employees,
      }),
    );
    fini = true;
    expect(r.shifts).toHaveLength(600);
    expect(r.unassigned).toBe(0);
    expect(tours).toBeGreaterThan(2);
  });
});
