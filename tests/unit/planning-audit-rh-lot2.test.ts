import { describe, expect, it } from "vitest";
import { checkEmployeeWeek, dailyMaxMinutes, elapsedSpanMinutes, type PlannedShift } from "@/lib/team/planning";
import { rankReplacements } from "@/lib/team/replacement";

/** Audit RH approfondi du 19/12, lot 2 (v0.631) : temps partiel, titre de travail, amplitude, demi-journées, réception. */
const sh = (date: string, startTime: string, endTime: string, breakMinutes = 0): PlannedShift => ({
  id: `${date}${startTime}`,
  employeeId: "e",
  team: "Salle",
  date,
  startTime,
  endTime,
  breakMinutes,
});
const MON = "2027-01-04";
const days = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"];
const rules = (a: { rule?: string }[]) => a.map((x) => x.rule);

describe("temps partiel : heures complémentaires", () => {
  const week = (h: string) => days.map((d) => sh(d, "10:00", h));
  it("24 h au contrat, 35 h planifiées : danger (L3123-9)", () => {
    const a = checkEmployeeWeek("e", "Salle", MON, week("17:00"), [], { partTime: true, contractMinutes: 24 * 60 });
    const x = a.find((y) => y.rule === "heures_complementaires")!;
    expect(x.level).toBe("danger");
    expect(x.message).toContain("35 h");
  });
  it("24 h au contrat : 26 h ok (≤ 1/10), 28 h au-delà du dixième, 33 h au-delà du tiers", () => {
    // 5 jours : 10:00-15:12 = 26 h ; 10:00-15:36 = 28 h ; 10:00-16:36 = 33 h.
    const at = (end: string) =>
      checkEmployeeWeek("e", "Salle", MON, week(end), [], { partTime: true, contractMinutes: 24 * 60 }).find(
        (y) => y.rule === "heures_complementaires",
      );
    expect(at("15:12")).toBeUndefined();
    expect(at("15:36")?.level).toBe("warning");
    expect(at("16:36")?.level).toBe("danger");
  });
  it("temps plein 35 h : jamais d'alerte d'heures complémentaires", () => {
    const a = checkEmployeeWeek("e", "Salle", MON, week("18:00"), [], { contractMinutes: 35 * 60 });
    expect(rules(a)).not.toContain("heures_complementaires");
  });
});

describe("titre de travail", () => {
  const one = [sh("2027-01-05", "10:00", "15:00")];
  it("expiré avant le shift : danger, sans montrer la date de fin", () => {
    const a = checkEmployeeWeek("e", "Salle", MON, one, [], { workPermitExpiry: "2026-06-30" });
    const x = a.find((y) => y.rule === "titre_travail")!;
    expect(x.level).toBe("danger");
    expect(x.message).not.toContain("30/06");
  });
  it("valide ce jour-là, titre sans fin, ou pas de titre : rien", () => {
    for (const exp of ["2027-01-05", null, undefined])
      expect(rules(checkEmployeeWeek("e", "Salle", MON, one, [], { workPermitExpiry: exp }))).not.toContain(
        "titre_travail",
      );
  });
  it("attendu mais pas encore reçu : danger", () => {
    expect(rules(checkEmployeeWeek("e", "Salle", MON, one, [], { workPermitExpiry: "" }))).toContain("titre_travail");
  });
});

describe("amplitude, demi-journée et réception", () => {
  it("coupure 9 h-12 h puis 19 h-23 h 30 : amplitude 14 h 30 signalée ; 10 h-14 h + 18 h-23 h : rien", () => {
    const a = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "09:00", "12:00"), sh(MON, "19:00", "23:30")], []);
    expect(rules(a)).toContain("amplitude");
    const b = checkEmployeeWeek("e", "Salle", MON, [sh(MON, "10:00", "14:00"), sh(MON, "18:00", "23:00")], []);
    expect(rules(b)).not.toContain("amplitude");
  });
  it("congé le matin et shift le même jour : rappel", () => {
    const a = checkEmployeeWeek(
      "e",
      "Salle",
      MON,
      [sh(MON, "18:00", "23:00")],
      [{ employeeId: "e", date: MON, kind: "conge_paye", part: "matin" }],
    );
    expect(a.some((x) => x.level === "warning" && x.message.includes("matin"))).toBe(true);
  });
  it("réception : 12 h par jour (HCR)", () => {
    expect(dailyMaxMinutes("Réception")).toBe(12 * 60);
    expect(dailyMaxMinutes("Veilleur de nuit")).toBe(12 * 60);
    expect(dailyMaxMinutes("Salle")).toBe(11 * 60 + 30);
  });
  it("changement d'heure inchangé après l'accélération : nuit 22 h-6 h = 7 h en mars, 9 h en octobre", () => {
    expect(elapsedSpanMinutes("2027-03-27", "22:00", "06:00")).toBe(420);
    expect(elapsedSpanMinutes("2027-10-30", "22:00", "06:00")).toBe(540);
    expect(elapsedSpanMinutes("2027-07-10", "22:00", "06:00")).toBe(480);
  });
});

describe("fin de mois : extras et contingent", async () => {
  const { monthChecks } = await import("@/lib/team/month-close");
  const base = {
    establishmentId: "x",
    month: "2026-12",
    plannedOnly: [],
    pendingClock: 0,
    noShows: [],
    withoutContract: [],
    withoutHours: [],
    pendingAdvances: 0,
    sickness: [],
    entriesWithoutDpae: [],
    exits: [],
  };
  it("extra : 45 j rien, 55 j orange, 61 j rouge", () => {
    const at = (days: number) =>
      monthChecks({ ...base, extrasDays: [{ id: "a", name: "Léo", days }] }).find((c) => c.key === "extras");
    expect(at(45)).toBeUndefined();
    expect(at(55)?.severity).toBe("orange");
    expect(at(61)?.severity).toBe("rouge");
  });
  it("contingent : 280 h rien, 320 h orange, 365 h rouge", () => {
    const at = (hours: number) =>
      monthChecks({ ...base, overtimeYear: [{ id: "a", name: "Léo", hours }] }).find((c) => c.key === "contingent");
    expect(at(280)).toBeUndefined();
    expect(at(320)?.severity).toBe("orange");
    expect(at(365)?.severity).toBe("rouge");
  });
});

describe("absent le matin et l'après-midi pour deux motifs (C02-278)", () => {
  const moities = [
    { employeeId: "e", date: days[0]!, kind: "conge_paye", part: "matin" },
    { employeeId: "e", date: days[0]!, kind: "maladie", part: "apres_midi" },
  ];
  it("un shift ce jour-là est signalé comme sur une journée d'absence", () => {
    const lus = (abs: typeof moities) =>
      checkEmployeeWeek("e", "Salle", MON, [sh(days[0]!, "10:00", "15:00")], abs).map((a) => [a.level, a.message]);
    expect(lus(moities)).toEqual([
      ["danger", "Shift planifié le 04/01 malgré : Congé payé"],
      ["danger", "Shift planifié le 04/01 malgré : Arrêt maladie"],
    ]);
    expect(lus([moities[0]!])[0]![0]).toBe("warning");
  });
  it("cette personne n'est pas proposée comme remplaçante ; absente le matin seulement, si", () => {
    const cible = { ...sh(days[0]!, "18:00", "22:00"), employeeId: "autre" };
    const qui = [{ id: "e", name: "Ana", team: "Salle", opts: {} }];
    expect(rankReplacements(cible, MON, qui, [], moities)).toEqual([]);
    expect(rankReplacements(cible, MON, qui, [], [moities[0]!])).toHaveLength(1);
  });
});
