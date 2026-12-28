import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  checkEmployeeWeek,
  fmtHours,
  grossCost,
  hourlyRate,
  mondayOf,
  span,
  weekDates,
  workedMinutes,
  type PlannedShift,
} from "@/lib/team/planning";

const sh = (
  date: string,
  startTime: string,
  endTime: string,
  breakMinutes = 0,
  id = `${date}${startTime}`,
): PlannedShift => ({ id, employeeId: "e", team: "Salle", date, startTime, endTime, breakMinutes });
const MON = "2026-11-23";

describe("planning", () => {
  it("durées, minuit, semaines", () => {
    expect(span({ startTime: "18:00", endTime: "01:30" })).toEqual({ start: 1080, end: 1530 });
    expect(workedMinutes(sh(MON, "11:00", "22:00", 60))).toBe(600);
    expect(fmtHours(450)).toBe("7h30");
    expect(fmtHours(-60)).toBe("−1h");
    expect(mondayOf("2026-11-29")).toBe(MON);
    expect(mondayOf(MON)).toBe(MON);
    expect(weekDates(MON)[6]).toBe("2026-11-29");
  });

  it("alerte 48 h, journée trop longue, repos de 11 h, chevauchement, 2 jours de repos", () => {
    const week = weekDates(MON)
      .slice(0, 5)
      .map((d) => sh(d, "10:00", "23:30", 60)); // 12h30 × 5 = 62h30, repos 10h30
    const a = checkEmployeeWeek("e", "Salle", MON, week, []);
    expect(a.some((x) => x.message.includes("48 h maximum"))).toBe(true);
    expect(a.filter((x) => x.message.includes("11h30 maximum par jour"))).toHaveLength(5);
    expect(a.filter((x) => x.message.startsWith("Repos de 10h30 avant"))).toHaveLength(4);
    const late = checkEmployeeWeek(
      "e",
      "Salle",
      MON,
      [sh("2026-11-22", "18:00", "02:00"), sh(MON, "10:00", "15:00")],
      [],
    );
    expect(late.map((x) => x.message)).toContain("Repos de 8h avant le 23/11 : 11 h minimum");
    // Audit 360° (C02-026) : le repos après le dimanche se voit aussi dans la semaine du dimanche, sans compter le lundi.
    const sunday = [sh("2026-11-29", "18:00", "02:00", 30)];
    const next = checkEmployeeWeek("e", "Salle", MON, [...sunday, sh("2026-11-30", "10:00", "23:00")], []);
    expect(next.map((x) => x.message)).toEqual(["Repos de 8h avant le 30/11 : 11 h minimum"]);
    expect(checkEmployeeWeek("e", "Salle", MON, [sh("2026-11-30", "10:00", "23:00")], [])).toEqual([]);
    const overlap = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "15:00"), sh(MON, "14:00", "18:00")], []);
    expect(overlap[0]!.message).toMatch(/chevauchent/);
    const split = checkEmployeeWeek("e", "Cuisine", MON, [sh(MON, "10:00", "14:30"), sh(MON, "18:30", "23:00")], []);
    expect(split).toEqual([]);
    const six = weekDates(MON)
      .slice(0, 6)
      .map((d) => sh(d, "11:00", "15:00"));
    expect(checkEmployeeWeek("e", "Salle", MON, six, []).map((x) => x.level)).toEqual(["warning"]);
    expect(
      checkEmployeeWeek(
        "e",
        "Salle",
        MON,
        [sh(MON, "11:00", "15:00")],
        [{ employeeId: "e", date: MON, kind: "conge_paye", part: "journee" }],
      )[0]!.message,
    ).toMatch(/Congé payé/);
  });

  it("repos la nuit du changement d'heure : le temps réellement écoulé (C02-298)", () => {
    const rest = (sat: string, sun: string, end = "23:00") =>
      checkEmployeeWeek("e", "Salle", mondayOf(sat), [sh(sat, "17:00", end), sh(sun, "10:00", "15:00")], [])
        .map((x) => x.message)
        .filter((m) => m.startsWith("Repos de"));
    // Fin mars : 23 h à 10 h ne font que 10 h.
    expect(rest("2026-03-28", "2026-03-29")).toEqual(["Repos de 10h avant le 29/03 : 11 h minimum"]);
    // Fin octobre : 23 h 30 à 10 h font 11 h 30, pas d'alerte ; la semaine d'après, 10 h 30.
    expect(rest("2026-10-24", "2026-10-25", "23:30")).toEqual([]);
    expect(rest("2026-10-31", "2026-11-01", "23:30")).toEqual(["Repos de 10h30 avant le 01/11 : 11 h minimum"]);
    expect(rest("2026-03-21", "2026-03-22")).toEqual([]);
  });

  it("taux horaire et coût brut sans flottant", () => {
    expect(hourlyRate({ hourlyRateGross: "12.5", monthlyGross: null, weeklyHours: "39" })!.toString()).toBe("12.5");
    expect(
      hourlyRate({ hourlyRateGross: null, monthlyGross: "1801.80", weeklyHours: "35" })!.toDecimalPlaces(4).toString(),
    ).toBe("11.88");
    expect(hourlyRate({ hourlyRateGross: null, monthlyGross: null, weeklyHours: "35" })).toBeNull();
    expect(grossCost(450, new D("12.5")).toFixed(2)).toBe("93.75");
  });
});

describe("heures réelles et ratios", async () => {
  const { realWorkedMinutes, productivity, costPct } = await import("@/lib/team/planning");
  const base = {
    startTime: "11:00",
    endTime: "15:00",
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: null as Date | null,
  };
  it("heures réelles", () => {
    expect(realWorkedMinutes(base)).toBeNull();
    expect(realWorkedMinutes({ ...base, validatedAt: new Date() })).toBe(240);
    expect(realWorkedMinutes({ ...base, validatedAt: new Date(), actualEnd: "15:45", actualBreakMinutes: 15 })).toBe(
      270,
    );
    expect(realWorkedMinutes({ ...base, validatedAt: new Date(), noShow: true })).toBe(0);
  });
  it("productivité et coût en % du CA", () => {
    expect(productivity(new D("1250"), 600)!.toFixed(2)).toBe("125.00");
    expect(productivity(null, 600)).toBeNull();
    expect(productivity(new D("1250"), 0)).toBeNull();
    expect(costPct(new D("312.5"), new D("1250"))!.toString()).toBe("25");
    expect(costPct(new D("10"), new D("0"))).toBeNull();
  });
});
