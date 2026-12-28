import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  absenceCoversShift,
  absenceShort,
  absenceSpans,
  ageOn,
  costPct,
  dstWeekendDays,
  elapsedSpanMinutes,
  fmtHours,
  freeParts,
  grossCost,
  hourlyRateWithMethod,
  isDstWeekendDay,
  isoWeekNumber,
  legalLimits,
  maxAbsenceDays,
  minorRules,
  minorWeekRest,
  minutesInWindow,
  overlapsPart,
  parseTypedHours,
  postedAbsencesText,
  productivity,
  publishedForTeam,
  realWorkedMinutes,
  replacementCandidates,
  shiftColor,
  shiftInstants,
  shiftMeals,
  shortDate,
  shortNoticeDays,
  span,
  staffByHour,
  teamColor,
  templateHours,
  templateMinutes,
  toMinutes,
  weekDates,
  workedMinutes,
} from "@/lib/team/planning";

/** Tour 160 : règles du planning une par une, résultats calculés à la main (2026 : heure d'été du 29 mars au 25 octobre). */
const plage = (startTime: string, endTime: string, breakMinutes = 0) => ({ startTime, endTime, breakMinutes });

describe("durées", () => {
  it("heures en minutes, fin le lendemain, pause retirée sans passer sous zéro", () => {
    expect(toMinutes("09:35")).toBe(575);
    expect(span(plage("09:00", "09:00"))).toEqual({ start: 540, end: 1980 });
    expect(workedMinutes(plage("22:00", "02:15", 15))).toBe(240);
    expect(workedMinutes(plage("09:00", "10:00", 90))).toBe(0);
    expect(workedMinutes({ ...plage("09:00", "10:00", 90), date: "2026-10-25" })).toBe(0);
    expect(fmtHours(0)).toBe("0h");
    expect(fmtHours(65)).toBe("1h05");
    expect(fmtHours(-65)).toBe("−1h05");
    expect(shortDate("2026-12-07")).toBe("07/12");
    expect(weekDates("2026-12-28").at(-1)).toBe("2027-01-03");
  });
  it("shift prédéfini avec coupure : la pause ne compte que pour le premier service", () => {
    const t = { ...plage("10:00", "14:30", 30), resumeStart: "18:30", resumeEnd: "23:00" };
    expect(templateMinutes(t)).toBe(240 + 270);
    expect(templateHours(t)).toBe("10:00–14:30 / 18:30–23:00");
    for (const x of [{ resumeStart: null }, { resumeEnd: null }]) {
      expect(templateMinutes({ ...t, ...x })).toBe(240);
      expect(templateHours({ ...t, ...x })).toBe("10:00–14:30");
    }
  });
  it("part d'un service dans la nuit, avant ou après minuit", () => {
    expect(minutesInWindow(plage("20:00", "01:00"), 1320, 420)).toBe(180);
    expect(minutesInWindow(plage("05:00", "08:00"), 1320, 420)).toBe(120);
    expect(minutesInWindow(plage("07:00", "22:00"), 1320, 420)).toBe(0);
    expect(minutesInWindow(plage("21:00", "08:00"), 1320, 420)).toBe(540);
    expect(minutesInWindow(plage("11:00", "15:00"), 720, 840)).toBe(120);
    expect(minutesInWindow(plage("23:00", "13:00"), 720, 840)).toBe(60);
  });
  it("heures faites : seulement validées, le réel d'abord", () => {
    const shift = {
      ...plage("18:00", "23:00", 30),
      actualStart: null,
      actualEnd: null,
      actualBreakMinutes: null,
      noShow: false,
      validatedAt: new Date(),
    };
    expect(realWorkedMinutes(shift)).toBe(270);
    expect(realWorkedMinutes({ ...shift, validatedAt: null })).toBeNull();
    expect(realWorkedMinutes({ ...shift, noShow: true })).toBe(0);
    const reel = { ...shift, actualStart: "18:10", actualEnd: "23:40", actualBreakMinutes: 0 };
    expect(realWorkedMinutes(reel)).toBe(330);
    expect(realWorkedMinutes({ ...reel, date: "2026-12-08" })).toBe(330);
    expect(realWorkedMinutes({ ...shift, date: "2026-12-08", actualBreakMinutes: 400 })).toBe(0);
  });
});

describe("changement d'heure", () => {
  it("le dernier dimanche de mars et d'octobre, et la veille", () => {
    const jours = ["2026-03-28", "2026-03-29", "2026-10-24", "2026-10-25"];
    expect(dstWeekendDays("2026-01-01", "2026-12-31")).toEqual(jours);
    expect(dstWeekendDays("2026-03-29", "2026-10-24")).toEqual(jours.slice(1, 3));
    expect(dstWeekendDays("2025-10-26", "2026-03-28")).toEqual(["2025-10-26", "2026-03-28"]);
    expect(jours.every(isDstWeekendDay)).toBe(true);
    // 28 février, 29 novembre : dernier dimanche ou veille d'un autre mois. 27 et 30 mars : à côté.
    for (const j of ["2026-02-28", "2026-11-29", "2026-03-27", "2026-03-30"]) expect(isDstWeekendDay(j)).toBe(false);
  });
  it("instants réels, en été, en hiver et la nuit du changement", () => {
    const iso = (...x: [string, string, string]) => {
      const { start, end } = shiftInstants(...x);
      return [start.toISOString().slice(5, 16), end.toISOString().slice(5, 16)];
    };
    expect(iso("2026-07-01", "18:05", "02:00")).toEqual(["07-01T16:05", "07-02T00:00"]);
    expect(iso("2026-12-08", "18:05", "00:00")).toEqual(["12-08T17:05", "12-08T23:00"]);
    expect(iso("2026-12-08", "10:00", "15:00")).toEqual(["12-08T09:00", "12-08T14:00"]);
    // 2 h 30 n'existe pas le 29 mars : lu 3 h 30. Le 25 octobre, il existe deux fois : la seconde.
    expect(iso("2026-03-29", "02:30", "10:00")).toEqual(["03-29T01:30", "03-29T08:00"]);
    expect(iso("2026-10-25", "02:30", "10:00")).toEqual(["10-25T01:30", "10-25T09:00"]);
    // Avant 1996, l'heure d'hiver revenait fin septembre.
    expect(iso("1995-10-10", "10:00", "12:00")).toEqual(["10-10T09:00", "10-10T11:00"]);
  });
  it("une heure de moins ou de plus, seulement si le service traverse", () => {
    expect(elapsedSpanMinutes("2026-03-28", "22:00", "06:00")).toBe(420);
    expect(elapsedSpanMinutes("2026-10-24", "22:00", "06:00")).toBe(540);
    expect(elapsedSpanMinutes("2026-10-25", "10:00", "18:00")).toBe(480);
    expect(elapsedSpanMinutes("2026-10-24", "18:00", "00:00")).toBe(360);
  });
});

describe("absences", () => {
  it("jours posés en une fois : un an pour un arrêt, 62 pour un congé", () => {
    expect([maxAbsenceDays("maladie"), maxAbsenceDays("conge_paye")]).toEqual([366, 62]);
  });
  it("une demi-journée couvre le service entièrement du matin ou de l'après-midi", () => {
    const couvre = (part: string, debut: string, fin: string) => absenceCoversShift(part, plage(debut, fin));
    expect(couvre("journee", "18:00", "02:00")).toBe(true);
    expect(couvre("matin", "09:00", "16:00")).toBe(true);
    expect(couvre("matin", "09:00", "16:01")).toBe(false);
    expect(couvre("matin", "13:59", "15:00")).toBe(true);
    expect(couvre("matin", "14:00", "15:00")).toBe(false);
    expect(couvre("matin", "10:00", "02:00")).toBe(false);
    expect(couvre("matin", "10:00", "10:00")).toBe(false);
    expect(couvre("apres_midi", "14:00", "22:00")).toBe(true);
    expect(couvre("apres_midi", "13:59", "22:00")).toBe(false);
    expect(couvre("autre", "15:00", "22:00")).toBe(false);
  });
  it("moitiés de journée encore libres", () => {
    expect(overlapsPart("matin", "apres_midi")).toBe(false);
    for (const [a, b] of [
      ["matin", "matin"],
      ["journee", "matin"],
      ["matin", "journee"],
    ] as const)
      expect(overlapsPart(a, b)).toBe(true);
    expect(freeParts("journee", [])).toEqual(["journee"]);
    expect(freeParts("journee", ["matin"])).toEqual(["apres_midi"]);
    expect(freeParts("journee", ["matin", "apres_midi"])).toEqual([]);
    expect(freeParts("matin", ["apres_midi"])).toEqual(["matin"]);
  });
  it("jours qui se suivent regroupés, écrits en clair", () => {
    const a = (date: string, kind: string, part = "journee") => ({ date, kind, part });
    const lignes = [
      a("2026-12-31", "maladie"),
      a("2027-01-01", "maladie"),
      a("2026-12-30", "maladie"),
      a("2027-01-03", "maladie"),
      a("2027-01-05", "formation", "matin"),
      a("2027-01-06", "formation", "apres_midi"),
    ];
    expect(absenceSpans(lignes)).toHaveLength(4);
    expect(postedAbsencesText(lignes)).toBe(
      "Arrêt maladie du 30/12 au 01/01, Arrêt maladie le 03/01, Formation le 05/01 (matin), Formation le 06/01 (après-midi)",
    );
    expect([absenceShort("absent"), absenceShort("conge_paye"), absenceShort("inconnu")]).toEqual([
      "Absent",
      "CP",
      "inconnu",
    ]);
  });
  it("prévenance d'un temps partiel : de 0 à 6 jours après la publication, au jour de Paris", () => {
    const publie = new Date("2026-12-01T10:00:00Z");
    const reste = (jour: string, change: string) => shortNoticeDays(jour, new Date(change), publie);
    expect(reste("2026-12-08", "2026-12-02T10:00:00Z")).toBe(6);
    expect(reste("2026-12-09", "2026-12-02T10:00:00Z")).toBeNull();
    expect(reste("2026-12-02", "2026-12-02T10:00:00Z")).toBe(0);
    expect(reste("2026-12-01", "2026-12-02T10:00:00Z")).toBeNull();
    expect(reste("2026-12-03", "2026-12-01T10:00:00Z")).toBeNull();
    // 23 h 30 UTC : déjà le lendemain à Paris.
    expect(reste("2026-12-08", "2026-12-02T23:30:00Z")).toBe(5);
    expect(shortNoticeDays("2026-12-03", publie, null)).toBeNull();
  });
});

describe("publication", () => {
  it("toutes les équipes, ou seulement celles publiées", () => {
    const publishedAt = new Date("2026-12-01T10:00:00Z");
    expect(publishedForTeam({ publishedAt, publishedTeams: null }, "Salle")).toBe(true);
    expect(publishedForTeam({ publishedAt, publishedTeams: ["Salle"] }, "Salle")).toBe(true);
    expect(publishedForTeam({ publishedAt, publishedTeams: ["Cuisine"] }, "Salle")).toBe(false);
    expect(publishedForTeam({ publishedAt: null, publishedTeams: ["Salle"] }, "Salle")).toBe(false);
    expect(publishedForTeam(null, "Salle")).toBe(false);
  });
});

describe("mineurs", () => {
  it("âge révolu le jour de l'anniversaire, pas la veille", () => {
    expect(ageOn("2008-12-09", "2026-12-08")).toBe(17);
    expect(ageOn("2008-12-09", "2026-12-09")).toBe(18);
    expect(ageOn("2008-12-09", "2026-11-30")).toBe(17);
    expect(ageOn("2008-11-30", "2026-12-01")).toBe(18);
    expect([minorRules("2010-12-09", "2026-12-08")?.label, minorRules("2010-12-09", "2026-12-09")?.label]).toEqual([
      "moins de 16 ans",
      "16-17 ans",
    ]);
    expect(minorRules(null, "2026-12-08")).toBeNull();
  });
  it("limites par âge, en minutes", () => {
    expect(legalLimits("Salle", null, "2026-12-08")).toEqual({ day: 690, week: 2880, rest: 660 });
    expect(legalLimits("Salle", "2010-06-01", "2026-12-08")).toEqual({ day: 480, week: 2100, rest: 720 });
    expect(legalLimits("Salle", "2011-06-01", "2026-12-08")).toEqual({ day: 420, week: 2100, rest: 840 });
  });
  it("deux jours libres qui se suivent, du lundi au dimanche", () => {
    const libre = (...jours: number[]) => minorWeekRest(Array.from({ length: 7 }, (_, i) => jours.includes(i)));
    expect([libre(5, 6), libre(0, 1), libre(0, 6), libre(0, 5), libre(1, 6), libre(6)]).toEqual([
      "ok",
      "ok",
      "dimanche_lundi",
      "manque",
      "manque",
      "manque",
    ]);
  });
});

describe("couleurs, repas, coûts", () => {
  it("couleur de l'équipe, sauf couleur choisie", () => {
    expect(["Cuisine", "Bar", "Bureau"].map(teamColor)).toEqual(["orange", "bleu", "violet"]);
    expect(shiftColor({ team: "Cuisine" }).key).toBe("orange");
    expect(shiftColor({ team: "Cuisine", color: "vert" }).key).toBe("vert");
    expect(shiftColor({ team: "Cuisine", color: "turquoise" }).key).toBe("orange");
  });
  it("repas des services venus", () => {
    expect(shiftMeals([{ meals: 2 }, { meals: 1, noShow: false }, { meals: 5, noShow: true }])).toBe(3);
  });
  it("coût, productivité et part du chiffre d'affaires", () => {
    // 12,35 € × 90 min = 18,525 €, arrondi au centime supérieur.
    expect(grossCost(90, new D("12.35")).toFixed(2)).toBe("18.53");
    expect(productivity(new D("1000"), 480)?.toFixed(2)).toBe("125.00");
    expect(productivity(new D("1000"), 0)).toBeNull();
    expect(productivity(null, 480)).toBeNull();
    expect(costPct(new D("350.5"), new D("1000"))?.toFixed(1)).toBe("35.1");
    expect(costPct(new D("350"), new D("0"))).toBeNull();
    expect(costPct(null, new D("1000"))).toBeNull();
    // Chiffre d'affaires de moins de 1 €, durée d'une minute : calculés quand même.
    expect(costPct(new D("0.25"), new D("0.50"))?.toFixed()).toBe("50");
    expect(productivity(new D("1"), 1)?.toFixed()).toBe("60");
    // 100 € ÷ 7 min × 60 = 857,142… ; 10 € × 1 min = 0,1666… ; 1 ÷ 3 = 33,33… %.
    expect(productivity(new D("100"), 7)?.toFixed()).toBe("857.14");
    expect(grossCost(1, new D("10")).toFixed()).toBe("0.17");
    expect(costPct(new D("1"), new D("3"))?.toFixed()).toBe("33.3");
  });
  it("taux horaire saisi d'abord, sinon salaire du mois divisé par les heures payées", () => {
    const taux = (hourlyRateGross: string | null, monthlyGross: string | null, weeklyHours: string | null) => {
      const r = hourlyRateWithMethod({ hourlyRateGross, monthlyGross, weeklyHours });
      return r && [r.rate.toFixed(4), r.method];
    };
    expect(taux("13.50", "2000.00", "35")).toEqual(["13.5000", "hourly"]);
    // 30 h × 52 ÷ 12 = 130 h : 1 690 € ÷ 130 = 13 €.
    expect(taux(null, "1690.00", "30")).toEqual(["13.0000", "monthly_converted"]);
    expect(taux(null, "1690.00", null)).toBeNull();
    expect(taux(null, null, "30")).toBeNull();
    expect(hourlyRateWithMethod(null)).toBeNull();
  });
});

describe("semaines, présence, remplaçants, saisie", () => {
  it("numéro de semaine ISO autour du Nouvel An", () => {
    const jours = ["2026-01-01", "2025-12-29", "2025-12-28", "2026-12-28", "2027-01-03", "2027-01-04", "2021-01-03"];
    expect(jours.map(isoWeekNumber)).toEqual([1, 1, 52, 53, 53, 1, 53]);
    expect(isoWeekNumber("2026-07-15")).toBe(29);
  });
  it("présent sur une heure s'il en fait au moins 30 minutes, après minuit compris", () => {
    const x = (startTime: string, endTime: string, team = "Salle", employeeId: string | null = "a") => ({
      startTime,
      endTime,
      team,
      employeeId,
    });
    const heures = staffByHour(
      [x("10:30", "13:30"), x("10:31", "13:29", "Cuisine"), x("11:00", "12:00"), x("11:00", "12:00", "Salle", null)],
      10,
      14,
    );
    expect(heures).toEqual([
      { hour: 10, count: 1, open: 0, teams: { Salle: 1 } },
      { hour: 11, count: 3, open: 1, teams: { Salle: 2, Cuisine: 1 } },
      { hour: 12, count: 2, open: 0, teams: { Salle: 1, Cuisine: 1 } },
      { hour: 13, count: 1, open: 0, teams: { Salle: 1 } },
    ]);
    expect(staffByHour([x("22:00", "01:30")], 24, 27).map((h) => h.count)).toEqual([1, 1, 0]);
  });
  it("remplaçants : même équipe, libres ce jour-là, les moins chargés d'abord, trois au plus", () => {
    const p = (id: string, minutes: number, plus: object = {}, absences: { date: string }[] = []) => ({
      employee: { id, firstName: id, lastName: "Martin", team: "Salle", ...plus },
      minutes,
      absences,
    });
    const rows = [
      p("Zoé", 600),
      p("Ana", 600),
      p("Tom", 1200),
      p("Lou", 60),
      p("Eva", 0, { team: "Cuisine" }),
      p("Max", 0, { archivedAt: new Date() }),
      p("Ida", 0, {}, [{ date: "2026-12-08" }]),
      p("Noé", 0),
    ];
    const shifts = [
      { date: "2026-12-08", employeeId: "Noé" },
      { date: "2026-12-09", employeeId: "Lou" },
      { date: "2026-12-08", employeeId: null },
    ];
    expect(replacementCandidates(rows, shifts, "2026-12-08", "Salle")).toEqual([
      { id: "Lou", name: "Lou M.", minutes: 60 },
      { id: "Ana", name: "Ana M.", minutes: 600 },
      { id: "Zoé", name: "Zoé M.", minutes: 600 },
    ]);
    expect(replacementCandidates(rows, shifts, "2026-12-09", "Salle", 1).map((c) => c.id)).toEqual(["Ida"]);
  });
  it("horaires tapés à la main", () => {
    const lu = (raw: string) => {
      const r = parseTypedHours(raw);
      return r && `${r.startTime}-${r.endTime}`;
    };
    expect(lu("9h30-14h30")).toBe("09:30-14:30");
    expect(lu(" 9 à 14H ")).toBe("09:00-14:00");
    expect(lu("18h - 24h")).toBe("18:00-00:00");
    expect(lu("18h-23h59")).toBe("18:00-23:59");
    for (const faux of ["18h-24h01", "18h-25h", "18h-23h60", "9h-9h", "9h", "25h-9h", "midi"])
      expect(lu(faux)).toBeNull();
    expect(lu(`9-14${" ".repeat(40)}`)).toBe("09:00-14:00");
    // 30 caractères au plus.
    expect(lu(`9${" ".repeat(26)}-14`)).toBe("09:00-14:00");
    expect(lu(`9${" ".repeat(27)}-14`)).toBeNull();
  });
});
