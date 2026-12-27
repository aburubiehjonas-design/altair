import { describe, expect, it } from "vitest";
import { dayMinutesAfterMidnight, dayNightMinutes, nightMinutesBetween } from "@/lib/team/day-hours";
import { monthChecks, VARIABLE_FIELDS } from "@/lib/team/month-close";
import { compareYears, type YearSide } from "@/lib/finance/rh-payroll";

const shift = (
  startTime: string,
  endTime: string,
  extra: Partial<Parameters<typeof dayNightMinutes>[0][number]> = {},
) => ({
  startTime,
  endTime,
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: null,
  ...extra,
});

describe("audit RH 21/12 · heures de nuit (22 h - 7 h)", () => {
  it("compte les minutes entre 22 h et 7 h, fin le lendemain comprise", () => {
    expect(nightMinutesBetween("18:30", "23:00")).toBe(60);
    expect(nightMinutesBetween("09:30", "14:30")).toBe(0);
    expect(nightMinutesBetween("20:00", "02:00")).toBe(240);
    expect(nightMinutesBetween("05:00", "12:00")).toBe(120);
    expect(nightMinutesBetween("21:00", "08:00")).toBe(540);
  });
  it("suit les heures réelles d'un shift validé et ne dépasse jamais les heures du jour", () => {
    const v = shift("18:00", "23:00", { actualEnd: "00:30", validatedAt: new Date() });
    expect(dayNightMinutes([v], [], { minutes: 390, method: "validated" })).toBe(150);
    expect(dayNightMinutes([shift("22:00", "06:00")], [], { minutes: 60, method: "planning" })).toBe(60);
    expect(dayNightMinutes([shift("22:00", "06:00", { noShow: true })], [], { minutes: 0, method: "validated" })).toBe(
      0,
    );
  });
  it("prend les pointages à l'heure de Paris", () => {
    const ev = [
      { kind: "in", at: new Date("2026-12-20T20:00:00Z"), status: "ok" }, // 21:00 Paris
      { kind: "out", at: new Date("2026-12-20T23:30:00Z"), status: "ok" }, // 00:30 Paris
    ];
    expect(dayNightMinutes([], ev, { minutes: 210, method: "clock" })).toBe(150);
  });
  it("heures après minuit : fin le lendemain, minuit pile, et pointage commencé après minuit", () => {
    const h = { minutes: 480, method: "planning" as const };
    expect(dayMinutesAfterMidnight("2026-12-31", [shift("18:00", "02:00")], [], h)).toBe(120);
    expect(dayMinutesAfterMidnight("2026-12-31", [shift("18:00", "00:00")], [], h)).toBe(0);
    expect(dayMinutesAfterMidnight("2026-12-31", [shift("10:00", "15:00")], [], h)).toBe(0);
    const ev = [
      { kind: "in", at: new Date("2026-12-31T23:30:00Z"), status: "ok" }, // 00:30 le 1er janvier
      { kind: "out", at: new Date("2027-01-01T02:00:00Z"), status: "ok" }, // 03:00
    ];
    expect(dayMinutesAfterMidnight("2026-12-31", [], ev, { minutes: 150, method: "clock" })).toBe(150);
  });
  it("service validé avec une arrivée réelle après minuit : tout tombe le lendemain, comme les pointages", () => {
    const val = (start: string, end: string, actualStart: string, actualEnd: string) =>
      shift(start, end, { actualStart, actualEnd, validatedAt: new Date() });
    const after = (s: ReturnType<typeof shift>, minutes: number) =>
      dayMinutesAfterMidnight("2026-12-31", [s], [], { minutes, method: "validated" });
    expect(after(val("18:00", "02:00", "00:15", "03:00"), 165)).toBe(165);
    expect(after(val("23:00", "03:00", "00:15", "03:00"), 165)).toBe(165);
    // Arrivée avancée ou décalée le même jour : rien ne change.
    expect(after(val("10:00", "15:00", "08:00", "15:00"), 420)).toBe(0);
    expect(after(val("18:00", "02:00", "17:30", "01:00"), 450)).toBe(60);
    // Les heures de nuit étaient déjà justes.
    expect(dayNightMinutes([val("18:00", "02:00", "00:15", "03:00")], [], { minutes: 165, method: "validated" })).toBe(
      165,
    );
  });
});

describe("audit RH 21/12 · fichier de la comptable", () => {
  it("a les colonnes nuit et jours fériés", () => {
    const keys = VARIABLE_FIELDS.map((f) => f.key);
    expect(keys).toContain("nuit");
    expect(keys).toContain("feries");
  });
  it("signale un salarié sous contrat sans heure ni absence", () => {
    const base = {
      establishmentId: "e1",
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
    expect(monthChecks(base).some((c) => c.key === "sans-activite")).toBe(false);
    const c = monthChecks({ ...base, idle: [{ id: "s1", name: "Sacha Fictif" }] }).find(
      (x) => x.key === "sans-activite",
    );
    expect(c).toMatchObject({ severity: "orange", href: "/equipe/s1" });
    expect(c!.detail).toContain("Sacha Fictif");
  });
});

describe("audit RH 21/12 · productivité sur les jours complets", () => {
  const side = (p: Partial<YearSide>): YearSide => ({
    actualLoaded: null,
    actualGross: null,
    actualMinutes: 277,
    salesHt: "123588.92",
    ratioActual: null,
    booked: null,
    ...p,
  });
  it("ne divise plus le CA de toute la période par quelques heures pointées", () => {
    const rows = compareYears(side({ productivityBase: { salesHt: null, minutes: 0 } }), side({}));
    expect(rows.find((r) => r.key === "productivity")!.current).toBeNull();
    const ok = compareYears(side({ productivityBase: { salesHt: "1200.00", minutes: 600 } }), side({}));
    expect(ok.find((r) => r.key === "productivity")!.current).toBe("120.00");
  });
});
