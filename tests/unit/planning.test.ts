import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { checkEmployeeWeek, fmtHours, frenchHolidays, grossCost, hourlyRate, mondayOf, span, weekDates, workedMinutes, type PlannedShift } from "@/lib/team/planning";

const sh = (date: string, startTime: string, endTime: string, breakMinutes = 0, id = `${date}${startTime}`): PlannedShift => ({ id, employeeId: "e", team: "Salle", date, startTime, endTime, breakMinutes });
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
    const week = weekDates(MON).slice(0, 5).map((d) => sh(d, "10:00", "23:30", 60)); // 12h30 × 5 = 62h30, repos 10h30
    const a = checkEmployeeWeek("e", "Salle", MON, week, []);
    expect(a.some((x) => x.message.includes("48 h maximum"))).toBe(true);
    expect(a.filter((x) => x.message.includes("11h30 maximum par jour"))).toHaveLength(5);
    expect(a.filter((x) => x.message.startsWith("Repos de 10h30 avant"))).toHaveLength(4);
    const late = checkEmployeeWeek("e", "Salle", MON, [sh("2026-11-22", "18:00", "02:00"), sh(MON, "10:00", "15:00")], []);
    expect(late.map((x) => x.message)).toContain("Repos de 8h avant le 23/11 : 11 h minimum");
    const overlap = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "15:00"), sh(MON, "14:00", "18:00")], []);
    expect(overlap[0]!.message).toMatch(/chevauchent/);
    const split = checkEmployeeWeek("e", "Cuisine", MON, [sh(MON, "10:00", "14:30"), sh(MON, "18:30", "23:00")], []);
    expect(split).toEqual([]);
    const six = weekDates(MON).slice(0, 6).map((d) => sh(d, "11:00", "15:00"));
    expect(checkEmployeeWeek("e", "Salle", MON, six, []).map((x) => x.level)).toEqual(["warning"]);
    expect(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "11:00", "15:00")], [{ employeeId: "e", date: MON, kind: "conge_paye", part: "journee" }])[0]!.message).toMatch(/Congé payé/);
  });

  it("REG-010 : pause, jeunes travailleurs, nuit, moyenne sur 12 semaines, jours fériés", () => {
    const msgs = (shifts: PlannedShift[], opts = {}, mon = MON) => checkEmployeeWeek("e", "Salle", mon, shifts, [], opts).map((x) => x.message);
    // Pause : 20 min dès 6 h (adulte), 30 min dès 4 h 30 (moins de 18 ans).
    expect(msgs([sh(MON, "10:00", "17:00")]).some((m) => /Pause de 20 min.*L3121-16/.test(m))).toBe(true);
    expect(msgs([sh(MON, "10:00", "17:00", 30)]).some((m) => m.startsWith("Pause"))).toBe(false);
    const ado = { birthDate: "2010-06-01" }; // 16 ans le 23/11/2026
    expect(msgs([sh(MON, "10:00", "15:00", 20)], ado).some((m) => /Pause de 30 min prévue au-delà de 4 h 30/.test(m))).toBe(true);
    // Temps travaillé, pause déduite : 18 h – 0 h sans pause atteint 6 h ; 10 h – 16 h 10 avec 15 min = 5 h 55, pas d'alerte.
    expect(msgs([sh(MON, "18:00", "00:00")]).some((m) => /Pause de 20 min/.test(m))).toBe(true);
    expect(msgs([sh(MON, "10:00", "16:10", 15)]).some((m) => m.startsWith("Pause"))).toBe(false);
    // Âge au jour du shift : né le 25/11/2008, majeur le 27/11/2026 (contrôle du lot 9).
    const birthday = msgs([sh("2026-11-27", "18:00", "23:30", 30)], { birthDate: "2008-11-25" });
    expect(birthday.some((m) => /ans/.test(m))).toBe(false);
    expect(msgs([sh(MON, "18:00", "23:30", 30)], { birthDate: "2008-11-25" }).some((m) => /17 ans planifié la nuit/.test(m))).toBe(true);
    // Repos des mineurs contrôlé aussi du dimanche précédent au lundi.
    expect(msgs([sh("2026-11-22", "14:00", "22:00", 30), sh(MON, "08:00", "12:00")], ado).some((m) => /repos de 10h avant le 23\/11, 12h minimum/.test(m))).toBe(true);
    // Apprenti de 16 ans planifié 9 h et jusqu'à 23 h : 8 h par jour et nuit interdite.
    const a = msgs([sh(MON, "13:00", "23:00", 60)], ado);
    expect(a.some((m) => /16 ans : 9h le 23\/11, 8 h maximum par jour/.test(m))).toBe(true);
    expect(a.some((m) => /planifié la nuit.*entre 22 h et 6 h.*L3163-2/.test(m))).toBe(true);
    expect(msgs([sh(MON, "13:00", "23:00", 60)], { birthDate: "1990-01-01" }).some((m) => /ans/.test(m))).toBe(false);
    // Moins de 16 ans : nuit dès 20 h, repos de 14 h.
    const young = msgs([sh(MON, "12:00", "20:30", 60), sh("2026-11-24", "09:00", "13:00")], { birthDate: "2011-01-01" });
    expect(young.some((m) => /15 ans planifié la nuit.*20 h/.test(m))).toBe(true);
    expect(young.some((m) => /repos de 12h30 avant le 24\/11, 14h minimum/.test(m))).toBe(true);
    // Adulte : travail de nuit signalé à partir de deux shifts de 3 h ou plus entre 22 h et 7 h (pause déduite), pas pour un seul.
    expect(msgs([sh(MON, "20:00", "02:00", 20)]).some((m) => /entre 22 h et 7 h/.test(m))).toBe(false);
    expect(msgs([sh(MON, "20:00", "02:00", 20), sh("2026-11-25", "20:00", "02:00", 20)]).some((m) => /2 shifts avec 3 h ou plus entre 22 h et 7 h/.test(m))).toBe(true);
    expect(msgs([sh(MON, "21:00", "01:00", 60), sh("2026-11-25", "21:00", "01:00", 60)]).some((m) => /entre 22 h et 7 h/.test(m))).toBe(false);
    // Moyenne sur 12 semaines au-delà de 46 h.
    // Deux shifts du même jour séparés de moins que la pause due : une seule période pour la pause.
    expect(msgs([sh(MON, "10:00", "14:00"), sh(MON, "14:10", "17:00")]).some((m) => /Pause de 20 min/.test(m))).toBe(true);
    expect(msgs([sh(MON, "10:00", "14:00"), sh(MON, "18:00", "22:00")]).some((m) => m.startsWith("Pause"))).toBe(false);
    // Pause d'un seul tenant : 10 min d'écart + 10 min de pause ne font pas 20 min consécutives.
    expect(msgs([sh(MON, "10:00", "13:00"), sh(MON, "13:10", "16:30", 10)]).some((m) => /Pause de 20 min/.test(m))).toBe(true);
    expect(msgs([sh(MON, "10:00", "13:00"), sh(MON, "13:10", "16:30", 20)]).some((m) => m.startsWith("Pause"))).toBe(false);
    // Pause de nuit déduite au prorata : 21 h – 2 h avec 60 min = 5 h de nuit × 4/5 = 3 h 12 (≥ 3 h) ; 22 h – 1 h avec 60 min = 2 h.
    expect(msgs([sh(MON, "21:00", "02:00", 60), sh("2026-11-25", "21:00", "02:00", 60)]).some((m) => /2 shifts avec 3 h ou plus entre 22 h et 7 h/.test(m))).toBe(true);
    const week = weekDates(MON).slice(0, 5).map((d) => sh(d, "10:00", "20:00", 60)); // 45 h
    expect(msgs(week, { previousWeeksMinutes: Array(11).fill(47 * 60) }).some((m) => /sur 12 semaines : 46 h au plus/.test(m))).toBe(true);
    expect(msgs(week, { previousWeeksMinutes: Array(11).fill(45 * 60) }).some((m) => /12 semaines/.test(m))).toBe(false);
    // Semaine sans planning (null) : pas de moyenne calculée sur un trou compté 0 h.
    expect(msgs(week, { previousWeeksMinutes: [...Array(10).fill(47 * 60), null] }).some((m) => /12 semaines/.test(m))).toBe(false);
    // Jours fériés : 1er mai et lundi de Pâques 2027.
    expect(frenchHolidays(2027).get("2027-03-29")).toMatch(/Pâques/);
    expect(msgs([sh("2027-05-01", "10:00", "15:00")], {}, "2027-04-26").some((m) => /1er mai.*salaire doublé.*L3133-6/.test(m))).toBe(true);
    expect(msgs([sh("2026-12-25", "10:00", "15:00")], {}, "2026-12-21").some((m) => /jour férié/.test(m))).toBe(true);
    // Shift du 30 avril qui passe minuit : il touche le 1er mai.
    expect(msgs([sh("2027-04-30", "20:00", "01:00")], {}, "2027-04-26").some((m) => /1er mai/.test(m))).toBe(true);
  });

  it("taux horaire et coût brut sans flottant", () => {
    expect(hourlyRate({ hourlyRateGross: "12.5", monthlyGross: null, weeklyHours: "39" })!.toString()).toBe("12.5");
    expect(hourlyRate({ hourlyRateGross: null, monthlyGross: "1801.80", weeklyHours: "35" })!.toDecimalPlaces(4).toString()).toBe("11.88");
    expect(hourlyRate({ hourlyRateGross: null, monthlyGross: null, weeklyHours: "35" })).toBeNull();
    expect(grossCost(450, new D("12.5")).toFixed(2)).toBe("93.75");
  });
});

describe("heures réelles et ratios", async () => {
  const { realWorkedMinutes, productivity, costPct } = await import("@/lib/team/planning");
  const base = { startTime: "11:00", endTime: "15:00", breakMinutes: 0, actualStart: null, actualEnd: null, actualBreakMinutes: null, noShow: false, validatedAt: null as Date | null };
  it("heures réelles", () => {
    expect(realWorkedMinutes(base)).toBeNull();
    expect(realWorkedMinutes({ ...base, validatedAt: new Date() })).toBe(240);
    expect(realWorkedMinutes({ ...base, validatedAt: new Date(), actualEnd: "15:45", actualBreakMinutes: 15 })).toBe(270);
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

describe("absence d'une demi-journée (revue lot 10)", () => {
  const abs = (date: string, part: string) => [{ employeeId: "e", date, kind: "maladie", part }];
  const conflict = (shifts: PlannedShift[], a: ReturnType<typeof abs>) => checkEmployeeWeek("e", "Salle", MON, shifts, a).some((x) => x.level === "danger" && /malgré/.test(x.message));
  it("le shift qui recouvre la demi-journée est en conflit, l'autre moitié reste libre", () => {
    expect(conflict([sh("2026-11-25", "14:00", "22:00")], abs("2026-11-25", "apres_midi"))).toBe(true);
    expect(conflict([sh("2026-11-25", "14:00", "22:00")], abs("2026-11-25", "matin"))).toBe(false);
    expect(conflict([sh("2026-11-25", "09:00", "12:30")], abs("2026-11-25", "matin"))).toBe(true);
    expect(conflict([sh("2026-11-25", "09:00", "12:30")], abs("2026-11-25", "apres_midi"))).toBe(false);
    // Shift de la veille qui passe minuit : il empiète sur l'absence du matin.
    expect(conflict([sh("2026-11-24", "19:00", "02:00")], abs("2026-11-25", "matin"))).toBe(true);
  });
});

