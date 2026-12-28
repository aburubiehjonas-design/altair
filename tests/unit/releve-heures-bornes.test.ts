import { describe, expect, it } from "vitest";
import {
  hm,
  monthDays,
  monthLabel,
  timesheetBlocks,
  timesheetDays,
  timesheetTotals,
  type TimesheetEvent,
  type TimesheetShift,
} from "@/lib/team/timesheet";

/** Relevé d'heures du mois : attendus calculés à la main (audit 360°, chantier 12, tour 160). */
const shift = (date: string, startTime: string, endTime: string, o: Partial<TimesheetShift> = {}): TimesheetShift => ({
  date,
  establishmentId: "e",
  startTime,
  endTime,
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: null,
  ...o,
});
/** Pointage à l'heure de Paris (UTC + 1 en novembre). */
const clock = (day: string, kind: string, hour: number, status = "ok"): TimesheetEvent => ({
  day,
  establishmentId: "e",
  kind,
  status,
  at: new Date(Date.parse(`${day}T00:00:00Z`) + (hour - 1) * 3_600_000),
});
const validatedAt = new Date("2026-11-30T10:00:00Z");
// Novembre 2026 commence un dimanche.
const shifts = [
  shift("2026-11-01", "10:00", "15:00", { breakMinutes: 30 }),
  shift("2026-11-02", "10:00", "15:00"),
  shift("2026-11-03", "10:00", "14:00", {
    validatedAt,
    actualStart: "10:00",
    actualEnd: "15:00",
    actualBreakMinutes: 0,
  }),
  shift("2026-11-04", "10:00", "14:00", { validatedAt, noShow: true }),
  shift("2026-11-05", "10:00", "14:00", { noShow: true }),
];
const events = [
  clock("2026-11-02", "in", 10),
  clock("2026-11-02", "out", 16),
  clock("2026-11-06", "in", 9, "a_valider"),
  clock("2026-11-09", "in", 9),
];
const absences = [
  { date: "2026-11-10", kind: "conge_paye", part: "journee" },
  { date: "2026-11-11", kind: "motif_inconnu", part: "matin" },
];
const days = timesheetDays("2026-11", shifts, events, absences);
const on = (d: number) => days[d - 1]!;

it("mois, jours et heures écrits", () => {
  expect([monthLabel("2026-01"), monthLabel("2026-12")]).toEqual(["janvier 2026", "décembre 2026"]);
  expect([monthDays("2028-02").length, monthDays("2026-11").length, monthDays("2026-11")[0]]).toEqual([
    29,
    30,
    "2026-11-01",
  ]);
  expect([0, 59, 60, 450, -65].map(hm)).toEqual(["0 h 00", "0 h 59", "1 h 00", "7 h 30", "-1 h 05"]);
});

describe("jour par jour", () => {
  it("planning, pointage, validation, non venu", () => {
    expect(on(1)).toMatchObject({
      planned: "10:00-15:00 (pause 30 min)",
      clocked: "",
      plannedMin: 270,
      minutes: 270,
      method: "planning",
    });
    expect(on(2)).toMatchObject({ planned: "10:00-15:00", clocked: "10:00-16:00", minutes: 360, method: "clock" });
    expect(on(3)).toMatchObject({ plannedMin: 240, minutes: 300, method: "validated" });
    expect(on(4)).toMatchObject({ planned: "10:00-14:00", minutes: 0, method: "validated" });
    expect(on(5).planned).toBe("");
  });
  it("pointage à valider, départ oublié et absences", () => {
    expect(on(6)).toMatchObject({ clocked: "", pendingClock: 1, minutes: 0 });
    expect(on(9).clocked).toBe("09:00-?");
    expect(on(10).absence).not.toContain("½");
    expect(on(11).absence).toBe("motif_inconnu (½)");
  });
});

it("semaines du lundi au dimanche, coupées au mois", () => {
  const t = timesheetTotals(days);
  expect(t.weeks.map((w) => [w.from.slice(8), w.to.slice(8)])).toEqual([
    ["01", "01"],
    ["02", "08"],
    ["09", "15"],
    ["16", "22"],
    ["23", "29"],
    ["30", "30"],
  ]);
  expect(t.weeks[0]).toMatchObject({ minutes: 270, plannedMin: 270 });
  expect(t.weeks[1]!.minutes).toBe(360 + 300 + on(5).minutes);
  expect(t.weeks.reduce((n, w) => n + w.plannedMin, 0)).toBe(t.plannedMin);
  expect(t).toMatchObject({ pendingClock: 1, byMethod: { validated: 2, clock: 1 } });
});

describe("document", () => {
  const blocks = (list = days, info: Parameters<typeof timesheetBlocks>[2] = { contractLabel: null }) =>
    timesheetBlocks("2026-11", list, info);
  const texts = (b: ReturnType<typeof blocks>) => b.flatMap((x) => ("text" in x ? [x.text] : []));
  const rows = (b: ReturnType<typeof blocks>) => b.flatMap((x) => (x.kind === "table" ? [x.rows] : []));
  it("seuls les jours où il s'est passé quelque chose ont une ligne", () => {
    const [table] = rows(blocks());
    expect(table!.map((r) => String(r[0]))).toEqual([
      "dim. 01/11",
      "lun. 02/11",
      "mar. 03/11",
      "mer. 04/11",
      ...(on(5).plannedMin || on(5).minutes ? ["jeu. 05/11"] : []),
      "ven. 06/11",
      "lun. 09/11",
      "mar. 10/11",
      "mer. 11/11",
    ]);
    const line = (d: string) => table!.find((r) => String(r[0]).includes(d))!.slice(1);
    expect(line("02/11")).toEqual(["10:00-15:00", "10:00-16:00", "", "6 h 00", "Pointage"]);
    expect(line("04/11")).toEqual(["10:00-14:00", "-", "", "0 h 00", "Validé"]);
    expect(line("06/11")).toEqual(["-", "à valider", "", "-", ""]);
  });
  it("contrat, mois en cours et mois vide", () => {
    expect(texts(blocks()).join("\n")).not.toMatch(/Contrat :|Mois en cours/);
    const full = texts(blocks(days, { contractLabel: "CDI 35 h", until: "2026-11-12" })).join("\n");
    expect(full).toContain("Contrat : CDI 35 h");
    expect(full).toContain("arrêté au 12/11/2026");
    const empty = blocks(timesheetDays("2026-11", [], [], []));
    expect(texts(empty).join("\n")).toContain("Aucune heure planifiée");
    expect(texts(empty).join("\n")).toContain("Écart retenu - planifié : 0 h 00.");
    expect(texts(empty).join("\n")).not.toMatch(/sur le planning faute|à valider, non/);
  });
  it("journée en partie validée : dite", () => {
    const list = timesheetDays("2026-11", [shifts[2]!, shift("2026-11-03", "18:00", "20:00")], [], []);
    expect(rows(blocks(list))[0]![0]!.at(-1)).toBe("Planning (en partie validé)");
    expect(rows(blocks(list))[0]![0]!.at(-2)).toBe("7 h 00");
  });
});
