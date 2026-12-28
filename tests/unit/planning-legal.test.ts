import { describe, expect, it } from "vitest";
import {
  shortNoticeDays,
  ageOn,
  checkEmployeeWeek,
  elapsedSpanMinutes,
  minutesInWindow,
  realWorkedMinutes,
  weekDates,
  type PlannedShift,
} from "@/lib/team/planning";

/** RH-001 (audit 13/12/2026) : mineurs, pause de 20 min, nuit, moyenne sur 12 semaines, 1er mai. Alertes seulement. */
const sh = (date: string, startTime: string, endTime: string, breakMinutes = 0): PlannedShift => ({
  id: `${date}${startTime}`,
  employeeId: "e",
  team: "Salle",
  date,
  startTime,
  endTime,
  breakMinutes,
});
const MON = "2026-12-07";
const msgs = (a: { message: string }[]) => a.map((x) => x.message);

describe("contrôles légaux du planning", () => {
  it("âge et minutes de nuit", () => {
    expect(ageOn("2010-12-08", MON)).toBe(15);
    expect(ageOn("2010-12-07", MON)).toBe(16);
    expect(minutesInWindow({ startTime: "18:00", endTime: "23:00" }, 22 * 60, 6 * 60)).toBe(60);
    expect(minutesInWindow({ startTime: "18:00", endTime: "02:00" }, 22 * 60, 7 * 60)).toBe(240);
    expect(minutesInWindow({ startTime: "05:00", endTime: "09:00" }, 22 * 60, 7 * 60)).toBe(120);
    expect(minutesInWindow({ startTime: "10:00", endTime: "15:00" }, 22 * 60, 7 * 60)).toBe(0);
  });

  it("reproduction de l'audit : salarié né en 2010, shift 18 h-23 h", () => {
    const a = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "18:00", "23:00")], [], { birthDate: "2010-03-01" });
    expect(msgs(a).some((m) => m.includes("Mineur après 22 h") && m.includes("R3163-2"))).toBe(true);
    expect(msgs(a).some((m) => m.includes("pause de 30 min dès 4h30"))).toBe(true);
    // Sans date de naissance : aucune règle des mineurs.
    expect(
      msgs(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "18:00", "23:00")], [])).some((m) => /mineur/i.test(m)),
    ).toBe(false);
  });

  it("mineur un jour férié : journée payée double pour un apprenti ; rien pour un majeur ni un jour ordinaire (C02-231)", () => {
    // Lundi 14 juillet 2025.
    const on = (day: string, birthDate: string) =>
      msgs(checkEmployeeWeek("e", "Salle", "2025-07-14", [sh(day, "10:00", "14:00")], [], { birthDate })).filter((m) =>
        m.includes("jour férié"),
      );
    expect(on("2025-07-14", "2009-06-01")).toEqual([expect.stringContaining("Fête nationale")]);
    expect(on("2025-07-15", "2009-06-01")).toEqual([]);
    expect(on("2025-07-14", "2000-06-01")).toEqual([]);
  });
  it("mineur : nuit après 23h30 interdite, 8 h par jour, 35 h, 12 h de repos, 2 jours de repos consécutifs", () => {
    const late = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "19:00", "00:30", 30)], [], { birthDate: "2009-06-01" });
    expect(late.find((x) => x.message.includes("Mineur la nuit"))?.level).toBe("danger");
    const week = weekDates(MON)
      .slice(0, 5)
      .map((d, i) => sh(d, i === 1 ? "08:00" : "11:00", "20:30", 60)); // 8h30 par jour
    const a = msgs(checkEmployeeWeek("e", "Salle", MON, week, [], { birthDate: "2009-06-01" }));
    expect(a.filter((m) => m.includes("8h maximum par jour pour un mineur"))).toHaveLength(5);
    expect(a.some((m) => m.includes("35 h maximum par semaine pour un mineur"))).toBe(true);
    expect(a.some((m) => m.startsWith("Repos de 11h30 avant") && m.includes("12 h minimum"))).toBe(true);
    const spread = [0, 2, 4, 6].map((i) => sh(weekDates(MON)[i]!, "11:00", "14:00"));
    expect(msgs(checkEmployeeWeek("e", "Salle", MON, spread, [], { birthDate: "2009-06-01" }))).toContain(
      "Mineur : 2 jours de repos consécutifs par semaine (C. trav. L3164-2)",
    );
    // Restaurant fermé le dimanche et le lundi : signalé en orange, jamais comme un manque (CA02-95).
    const tueToSat = [1, 2, 3, 4, 5].map((i) => sh(weekDates(MON)[i]!, "11:00", "14:00"));
    const rest = checkEmployeeWeek("e", "Salle", MON, tueToSat, [], { birthDate: "2009-06-01" }).filter((x) =>
      x.message.includes("L3164-2"),
    );
    expect(rest).toEqual([
      expect.objectContaining({ level: "warning", message: expect.stringContaining("le dimanche et le lundi") }),
    ]);
    // Moins de 16 ans : 7 h par jour, nuit dès 20 h.
    const young = msgs(
      checkEmployeeWeek("e", "Salle", MON, [sh(MON, "13:00", "21:00", 30)], [], { birthDate: "2011-01-01" }),
    );
    expect(young.some((m) => m.includes("7h maximum par jour"))).toBe(true);
    expect(young.some((m) => m.includes("interdit de 20h à 6h"))).toBe(true);
  });

  it("anniversaire en cours de semaine : les règles du jour suivent l'âge du jour (C02-149)", () => {
    const [mon, , , thu] = weekDates(MON);
    const late = [sh(mon!, "18:00", "23:00"), sh(thu!, "18:00", "23:00")];
    // 18 ans le mercredi : l'alerte reste le lundi, plus le jeudi.
    const a = msgs(checkEmployeeWeek("e", "Salle", MON, late, [], { birthDate: "2008-12-09" }));
    expect(a.some((m) => m.includes("Mineur après 22 h le 07/12"))).toBe(true);
    expect(a.some((m) => /mineur/i.test(m) && m.includes("10/12"))).toBe(false);
    // 16 ans le mercredi : 7 h par jour le lundi, 8 h le jeudi.
    const long = [sh(mon!, "10:00", "18:00", 30), sh(thu!, "10:00", "18:00", 30)];
    const b = msgs(checkEmployeeWeek("e", "Salle", MON, long, [], { birthDate: "2010-12-09" }));
    expect(b.filter((m) => m.includes("maximum par jour"))).toEqual([
      expect.stringMatching(/le 07\/12 : 7h maximum par jour pour un mineur/),
    ]);
  });

  it("pause de 20 min dès 6 h pour un adulte", () => {
    expect(msgs(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "16:30")], []))).toContain(
      "Shift de 6h30 le 07/12 : pause de 20 min dès 6 h (C. trav. L3121-16)",
    );
    expect(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "16:30", 20)], [])).toEqual([]);
    // Audit ChatGPT PEO-06 : 6 h atteintes sans pause = signalé ; 5 h 59 non.
    expect(msgs(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "16:00")], []))).toContain(
      "Shift de 6h le 07/12 : pause de 20 min dès 6 h (C. trav. L3121-16)",
    );
    expect(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "15:59")], [])).toEqual([]);
    // Deux postes à la suite, 8 h d'affilée : signalé (C02-290) ; une coupure ou une pause notée : non.
    const two = (next: string, pause = 0) =>
      msgs(checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "14:00"), sh(MON, next, "18:00", pause)], []));
    expect(two("14:00")).toEqual(["Shift de 8h le 07/12 : pause de 20 min dès 6 h (C. trav. L3121-16)"]);
    expect([two("14:00", 20), two("15:00")]).toEqual([[], []]);
  });

  it("travailleur de nuit, 1er mai, moyenne sur 12 semaines", () => {
    const night = [sh(MON, "20:00", "02:00", 30), sh(weekDates(MON)[1]!, "20:00", "02:00", 30)];
    expect(msgs(checkEmployeeWeek("e", "Salle", MON, night, [])).some((m) => m.startsWith("Travailleur de nuit"))).toBe(
      true,
    );
    const may = checkEmployeeWeek("e", "Salle", "2026-04-27", [sh("2026-05-01", "11:00", "15:00")], []);
    expect(may.map((x) => [x.level, x.message])).toEqual([
      ["warning", "Travail le 1er mai : payé double (C. trav. L3133-6)"],
    ]);
    const week = weekDates(MON)
      .slice(0, 5)
      .map((d) => sh(d, "09:00", "19:00", 30)); // 47h30
    const heavy = checkEmployeeWeek("e", "Salle", MON, week, [], { previousWeeksMinutes: Array(11).fill(47 * 60) });
    expect(msgs(heavy).some((m) => m.includes("en moyenne sur 12 semaines : 46 h maximum"))).toBe(true);
    const ok = checkEmployeeWeek("e", "Salle", MON, week, [], { previousWeeksMinutes: Array(11).fill(40 * 60) });
    expect(msgs(ok).some((m) => m.includes("12 semaines"))).toBe(false);
    // Audit ChatGPT JUR-14 : travailleur de nuit, 44 h en moyenne (45 h ici : signalé, sous les 46 h générales).
    const nightWeek = weekDates(MON)
      .slice(0, 5)
      .map((d) => sh(d, "18:00", "03:00", 0)); // 45h, 5 nuits de 5 h
    const nightHeavy = checkEmployeeWeek("e", "Salle", MON, nightWeek, [], {
      previousWeeksMinutes: Array(11).fill(45 * 60),
    });
    expect(msgs(nightHeavy).some((m) => m.includes("44 h maximum pour un travailleur de nuit"))).toBe(true);
  });
});

// Audit 60 métiers A-13 (v0.554) : temps partiel, coupures. Règle HCR depuis le tour 121 (avenant n° 2, art. 13 ; C02-273).
describe("temps partiel : coupures", () => {
  const MON2 = "2026-12-14";
  const s = (id: string, start: string, end: string) => ({
    id,
    employeeId: "p",
    team: "Salle",
    date: MON2,
    startTime: start,
    endTime: end,
    breakMinutes: 0,
  });
  const why = (sh: ReturnType<typeof s>[], opts = { partTime: true }) =>
    checkEmployeeWeek("p", "Salle", MON2, sh, [], opts).flatMap((x) => (x.rule === "temps_partiel" ? [x.message] : []));
  it("midi et soir : 5 h au plus, et 3 h de travail de chaque côté au-delà de 2 h", () => {
    expect(why([s("a", "11:00", "14:00"), s("b", "18:00", "21:00")])).toEqual([]);
    expect(why([s("a", "11:00", "14:00"), s("b", "19:00", "22:00")])).toEqual([]);
    expect(why([s("a", "11:00", "14:00"), s("b", "19:15", "22:15")])).toEqual([
      expect.stringContaining("coupure de 5h15 ; 5 h au plus"),
    ]);
    expect(why([s("a", "11:30", "14:00"), s("b", "18:00", "22:00")])).toEqual([
      expect.stringContaining("coupure de 4h ; au-delà de 2 h, au moins 3 h de travail avant et après"),
    ]);
    expect(why([s("a", "12:00", "14:00"), s("b", "16:00", "18:00")])).toEqual([]);
    expect(why([s("a", "11:30", "14:00"), s("b", "19:30", "22:00")], { partTime: false })).toEqual([]);
  });
  it("deux coupures, services qui s'enchaînent et journée trop courte", () => {
    expect(why([s("a", "08:00", "10:00"), s("b", "11:00", "12:00"), s("c", "13:00", "14:00")])[0]).toMatch(
      /2 coupures/,
    );
    // Deux postes à la suite : une seule période, donc une seule coupure.
    expect(why([s("a", "10:00", "12:00"), s("b", "12:00", "14:00"), s("c", "18:00", "21:00")])).toEqual([]);
    expect(why([s("a", "12:00", "13:30")])).toEqual([expect.stringContaining("moins de 2 h de travail d'affilée")]);
    expect(why([s("a", "12:00", "14:00")])).toEqual([]);
  });
});

// Audit 60 métiers A-15 (v0.559) : disponibilités déclarées, simple rappel orange.
describe("disponibilités déclarées", () => {
  const MON = "2026-12-14";
  const s = (date: string, start: string, end: string) => ({
    id: date + start,
    employeeId: "d",
    team: "Salle",
    date,
    startTime: start,
    endTime: end,
    breakMinutes: 0,
  });
  const run = (sh: ReturnType<typeof s>[], availability: Parameters<typeof checkEmployeeWeek>[5]) =>
    checkEmployeeWeek("d", "Salle", MON, sh, [], availability).filter((x) =>
      /indisponible|créneau déclaré/.test(x.message),
    );
  it("signale un shift sur un jour indisponible ou hors créneau, jamais en rouge", () => {
    const av = [
      { weekday: 1, status: "indisponible", fromTime: null, toTime: null, note: "Cours" },
      { weekday: 2, status: "partiel", fromTime: "18:00", toTime: "23:00" },
    ];
    const out = run([s("2026-12-14", "11:00", "15:00"), s("2026-12-15", "17:00", "22:00")], { availability: av });
    expect(out.map((x) => x.date)).toEqual(["2026-12-14", "2026-12-15"]);
    expect(out.every((x) => x.level === "warning")).toBe(true);
    expect(out[0]!.message).toMatch(/Cours/);
    expect(run([s("2026-12-15", "18:30", "23:00")], { availability: av })).toHaveLength(0);
    expect(run([s("2026-12-14", "11:00", "15:00")], {})).toHaveLength(0);
  });
});

describe("repos hebdomadaire continu (audit ChatGPT JUR-04)", () => {
  const W = weekDates(MON);
  const continuous = (shifts: ReturnType<typeof sh>[]) =>
    msgs(checkEmployeeWeek("e", "Salle", MON, shifts, [])).filter((m) => m.startsWith("Plus long repos"));
  it("deux jours libres séparés ne donnent pas 35 h d'affilée", () => {
    const shifts = [0, 2, 4, 5, 6].map((i) => sh(W[i]!, i === 0 ? "10:00" : "08:00", "23:00", 30));
    expect(continuous(shifts)).toHaveLength(1);
  });
  it("du samedi soir au lundi matin : 35 h, pas d'alerte", () => {
    const shifts = [0, 1, 2, 3, 4, 5].map((i) => sh(W[i]!, "10:00", "23:00", 60));
    expect(continuous(shifts)).toHaveLength(0);
  });
});

describe("changement d'heure (audit ChatGPT PEO-18)", () => {
  const v = {
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: new Date(),
  };
  it("nuit du passage à l'heure d'été : une heure de moins ; à l'heure d'hiver : une heure de plus", () => {
    expect(elapsedSpanMinutes("2027-03-27", "22:00", "06:00")).toBe(7 * 60);
    expect(elapsedSpanMinutes("2026-10-24", "22:00", "06:00")).toBe(9 * 60);
    expect(elapsedSpanMinutes("2026-12-18", "22:00", "06:00")).toBe(8 * 60);
    expect(elapsedSpanMinutes("2027-03-28", "10:00", "15:00")).toBe(5 * 60);
  });
  it("heures réelles validées : temps écoulé quand la date est connue, heures murales sinon", () => {
    expect(realWorkedMinutes({ ...v, date: "2026-10-24", startTime: "23:00", endTime: "07:00" })).toBe(9 * 60);
    expect(realWorkedMinutes({ ...v, startTime: "23:00", endTime: "07:00" })).toBe(8 * 60);
  });
});

describe("délai de prévenance du temps partiel (RHP-10)", () => {
  const pub = new Date("2026-12-10T09:00:00Z");
  it("changé après publication moins de 7 jours avant : signalé", () => {
    expect(shortNoticeDays("2026-12-18", new Date("2026-12-14T10:00:00Z"), pub)).toBe(4);
    expect(shortNoticeDays("2026-12-14", new Date("2026-12-14T10:00:00Z"), pub)).toBe(0);
  });
  it("avant publication, assez tôt, ou jour passé : rien", () => {
    expect(shortNoticeDays("2026-12-18", new Date("2026-12-09T10:00:00Z"), pub)).toBeNull();
    expect(shortNoticeDays("2026-12-25", new Date("2026-12-14T10:00:00Z"), pub)).toBeNull();
    expect(shortNoticeDays("2026-12-12", new Date("2026-12-14T10:00:00Z"), pub)).toBeNull();
    expect(shortNoticeDays("2026-12-18", new Date("2026-12-14T10:00:00Z"), null)).toBeNull();
  });
});
