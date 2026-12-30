import { describe, expect, it } from "vitest";
import { buildSessions, planGaps } from "@/lib/team/clock";
import {
  minutesApart,
  missedShift,
  kioskEveLabel,
  assignSessions,
  emargementStatus,
  initials,
  forgottenArrival,
  kioskStatus,
  offPlan,
  overlappingKeys,
  realDuration,
  serviceMinutes,
  shiftRange,
  suggestReal,
} from "@/lib/team/emargement";

const t = (hhmm: string, day = "2026-12-01") => new Date(`${day}T${hhmm}:00+01:00`);
const S = (id: string, startTime: string, endTime: string, breakMinutes = 30) => ({
  id,
  startTime,
  endTime,
  breakMinutes,
});

describe("Émargement : règles", () => {
  it("deux services de la même personne qui se chevauchent sont marqués, coupure et relève non (C02-300)", () => {
    const l = (key: string, employeeId: string, start: string, end: string) => ({ key, employeeId, start, end });
    const marked = (...x: ReturnType<typeof l>[]) => [...overlappingKeys(x)].sort();
    expect(marked(l("midi", "a", "10:00", "19:30"), l("soir", "a", "18:30", "22:30"))).toEqual(["midi", "soir"]);
    expect(marked(l("midi", "a", "10:00", "14:30"), l("soir", "a", "18:30", "22:30"))).toEqual([]);
    expect(marked(l("midi", "a", "10:00", "18:30"), l("soir", "a", "18:30", "22:30"))).toEqual([]);
    expect(marked(l("midi", "a", "10:00", "19:30"), l("soir", "b", "18:30", "22:30"))).toEqual([]);
    // Après minuit : la fin du premier déborde sur le second.
    expect(marked(l("soir", "a", "18:00", "02:00"), l("nuit", "a", "01:00", "04:00"))).toEqual(["nuit", "soir"]);
    // Trois services : seuls ceux qui se touchent sont marqués.
    expect(marked(l("m", "a", "08:00", "11:00"), l("x", "a", "12:00", "16:00"), l("s", "a", "15:00", "20:00"))).toEqual(
      ["s", "x"],
    );
  });

  it("minutes de journée de service : après minuit compte après 24 h", () => {
    expect(serviceMinutes("11:00")).toBe(660);
    expect(serviceMinutes("01:30")).toBe(25 * 60 + 30);
    expect(shiftRange({ startTime: "18:00", endTime: "01:00" })).toEqual({ start: 1080, end: 1500 });
  });

  it("statut de la borne : à venir, en retard, en cours, terminé, pas venu", () => {
    const shifts = [S("a", "11:00", "22:00")];
    expect(kioskStatus({ shifts, last: null, now: t("10:50") })).toBe("a_venir");
    expect(kioskStatus({ shifts, last: null, now: t("11:04") })).toBe("a_venir"); // tolérance 5 min
    expect(kioskStatus({ shifts, last: null, now: t("11:06") })).toBe("en_retard");
    expect(kioskStatus({ shifts, last: { kind: "in", at: t("11:10") }, now: t("12:00") })).toBe("en_cours");
    expect(kioskStatus({ shifts, last: { kind: "break_start", at: t("15:00") }, now: t("15:10") })).toBe("en_pause");
    expect(kioskStatus({ shifts, last: { kind: "out", at: t("22:01") }, now: t("22:05") })).toBe("termine");
    expect(kioskStatus({ shifts, last: null, now: t("22:30") })).toBe("absent");
    expect(kioskStatus({ shifts: [], last: null, now: t("12:00") })).toBe("sans_shift");
  });

  it("arrivée oubliée : dite après une heure, jamais pour un simple retard ni un service déjà fait (tour 133)", () => {
    const midi = S("a", "10:00", "14:30"),
      soir = S("b", "18:30", "22:30");
    const dit = (hhmm: string, last: Parameters<typeof forgottenArrival>[0]["last"] = null) =>
      forgottenArrival({ shifts: [midi, soir], last, now: t(hhmm) });
    expect([dit("09:00"), dit("10:40"), dit("11:00"), dit("14:35")]).toEqual([null, null, "10:00", "10:00"]);
    expect(dit("12:00", { kind: "in", at: t("10:02") })).toBeNull();
    // Coupure : le midi est fait, seul le soir peut manquer.
    const parti = { kind: "out" as const, at: t("14:32") };
    expect([dit("15:00", parti), dit("18:50", parti), dit("19:45", parti)]).toEqual([null, null, "18:30"]);
    expect(dit("23:00", { kind: "out", at: t("22:31") })).toBeNull();
    expect(forgottenArrival({ shifts: [], last: null, now: t("12:00") })).toBeNull();
  });

  it("coupure : après le départ du midi, le shift du soir redevient à venir puis en retard", () => {
    const shifts = [S("m", "11:00", "15:00", 0), S("s", "18:00", "23:00", 0)];
    const last = { kind: "out" as const, at: t("15:02") };
    expect(kioskStatus({ shifts, last, now: t("16:00") })).toBe("a_venir");
    expect(kioskStatus({ shifts, last, now: t("18:20") })).toBe("en_retard");
    // Midi manqué (audit RH 18/12, RHP-03) : entre les deux services, « pas venu » (comme l'Émargement), plus « à venir » ;
    // une fois l'heure du soir passée, « en retard » pour le shift du soir.
    expect(kioskStatus({ shifts, last: null, now: t("16:00") })).toBe("absent");
    expect(kioskStatus({ shifts, last: null, now: t("10:50") })).toBe("a_venir");
    expect(kioskStatus({ shifts, last: null, now: t("20:00") })).toBe("en_retard");
    expect(kioskStatus({ shifts, last: null, now: t("23:30") })).toBe("absent");
  });

  it("rattache chaque période pointée au bon shift (coupure)", () => {
    const shifts = [S("m", "11:00", "15:00", 0), S("s", "18:00", "23:00", 0)];
    const { sessions } = buildSessions([
      { kind: "in", at: t("10:55") },
      { kind: "out", at: t("15:05") },
      { kind: "in", at: t("18:10") },
      { kind: "out", at: t("23:20") },
    ]);
    const r = assignSessions(shifts, sessions, t("23:30"));
    expect(r.byShift.get("m")).toHaveLength(1);
    expect(r.byShift.get("s")).toHaveLength(1);
    expect(assignSessions([], sessions, t("23:30")).unassigned).toHaveLength(2);
  });

  it("départ du midi oublié : le midi garde sa période, et le retard du soir reste compté (tour 36)", () => {
    const shifts = [S("m", "10:00", "14:00", 0), S("s", "18:00", "23:00", 0)];
    const { sessions } = buildSessions([
      { kind: "in", at: t("10:00") },
      { kind: "in", at: t("18:25") },
      { kind: "out", at: t("23:00") },
    ]);
    for (const now of [t("23:30"), t("01:00", "2026-12-02"), t("09:00", "2026-12-02")]) {
      const r = assignSessions(shifts, sessions, now, "2026-12-01");
      expect(r.byShift.get("m")).toEqual([sessions[0]]);
      expect(r.byShift.get("s")).toEqual([sessions[1]]);
      expect(planGaps(shifts, sessions, now, "2026-12-01")).toMatchObject({ lateMinutes: 25, lateStart: "18:00" });
    }
  });

  it("heures réelles proposées : arrivée, départ, pause pointée ou à défaut prévue", () => {
    const shift = S("a", "11:00", "22:00", 30);
    const noBreak = buildSessions([
      { kind: "in", at: t("11:12") },
      { kind: "out", at: t("22:03") },
    ]).sessions;
    expect(suggestReal(shift, noBreak)).toEqual({
      start: "11:12",
      end: "22:03",
      breakMinutes: 30,
      breakClocked: false,
    });
    const withBreak = buildSessions([
      { kind: "in", at: t("11:00") },
      { kind: "break_start", at: t("15:00") },
      { kind: "break_end", at: t("15:45") },
      { kind: "out", at: t("22:00") },
    ]).sessions;
    expect(suggestReal(shift, withBreak)).toMatchObject({ breakMinutes: 45, breakClocked: true });
    expect(suggestReal(shift, buildSessions([{ kind: "in", at: t("11:00") }]).sessions)).toBeNull();
    expect(suggestReal(shift, [])).toBeNull();
    expect(realDuration("11:12", "22:03", 30)).toBe(621);
    expect(realDuration("18:00", "01:00", 0)).toBe(420);
  });

  it("écart à l'horaire prévu et statut de l'émargement", () => {
    expect(offPlan("11:00", t("11:04"))).toBe(false);
    expect(offPlan("11:00", t("11:12"))).toBe(true);
    const shift = S("a", "11:00", "15:00");
    const base = { shift, validated: false, noShow: false, sessions: [], day: "2026-12-01", today: "2026-12-01" };
    expect(emargementStatus({ ...base, now: t("10:00") })).toBe("a_venir");
    expect(emargementStatus({ ...base, now: t("12:00") })).toBe("en_retard");
    expect(emargementStatus({ ...base, now: t("16:00") })).toBe("a_traiter");
    expect(emargementStatus({ ...base, validated: true, now: t("16:00") })).toBe("valide");
    expect(emargementStatus({ ...base, validated: true, noShow: true, now: t("16:00") })).toBe("absent_valide");
    // Pointé sans réseau : jamais « en retard » ni proposé en « pas venu » avant la décision du responsable.
    expect(emargementStatus({ ...base, pending: true, now: t("12:00") })).toBe("pointage_a_valider");
    expect(emargementStatus({ ...base, pending: true, now: t("16:00") })).toBe("pointage_a_valider");
    expect(emargementStatus({ ...base, pending: true, validated: true, now: t("16:00") })).toBe("valide");
    expect(emargementStatus({ ...base, shift: null, now: t("16:00") })).toBe("sans_shift");
    // Pointé par erreur puis annulé : plus d'alerte rouge ; avec un shift, la journée reste à traiter (tour 32).
    expect(emargementStatus({ ...base, shift: null, cancelled: true, now: t("16:00") })).toBe("annule");
    expect(emargementStatus({ ...base, cancelled: true, now: t("16:00") })).toBe("a_traiter");
    expect(initials("Léa", "martin")).toBe("LM");
  });
});

describe("Borne : service manqué (AP-12, audit applis v0.571)", () => {
  // Heures de Paris (UTC+1 en décembre).
  const now = new Date("2026-12-18T13:30:00Z"); // 14 h 30 à Paris
  const lunch = { id: "a", startTime: "11:00", endTime: "15:00", breakMinutes: 0 };
  const dinner = { id: "b", startTime: "18:00", endTime: "23:00", breakMinutes: 0 };
  it("midi fini sans pointage, soir à venir : le midi est signalé", () => {
    expect(missedShift({ shifts: [dinner, lunch], last: null, now: new Date("2026-12-18T15:30:00Z") })).toBe("11:00");
  });
  it("rien de fini, ou déjà pointé : rien à signaler", () => {
    expect(missedShift({ shifts: [lunch, dinner], last: null, now })).toBeNull();
    expect(
      missedShift({
        shifts: [lunch, dinner],
        last: { kind: "out", at: new Date("2026-12-18T14:00:00Z") },
        now: new Date("2026-12-18T15:30:00Z"),
      }),
    ).toBeNull();
  });
});

describe("départ oublié (audit RH 23/12)", () => {
  it("la veille : « à traiter » ; service de nuit encore ouvert ou journée en cours : « en cours »", () => {
    const shift = { id: "a", startTime: "10:00", endTime: "15:00", breakMinutes: 0 };
    const base = { shift, validated: false, noShow: false, day: "2026-11-28", today: "2026-11-29" };
    const open = (at: string) => buildSessions([{ kind: "in" as const, at: new Date(at) }]).sessions;
    const now = new Date("2026-11-29T09:00:00+01:00");
    expect(emargementStatus({ ...base, sessions: open("2026-11-28T10:00:00+01:00"), now })).toBe("a_traiter");
    expect(emargementStatus({ ...base, sessions: open("2026-11-28T22:00:00+01:00"), now })).toBe("en_cours");
    expect(
      emargementStatus({
        ...base,
        today: base.day,
        sessions: open("2026-11-28T10:00:00+01:00"),
        now: new Date("2026-11-28T12:00:00+01:00"),
      }),
    ).toBe("en_cours");
  });
});

describe("kioskEveLabel (borne la nuit)", () => {
  it("nomme la journée de service de la veille entre minuit et 5 h (heure de Paris)", () => {
    expect(kioskEveLabel(new Date("2026-12-23T00:27:00Z"))).toBe("mardi 22 décembre");
    expect(kioskEveLabel(new Date("2027-01-01T03:59:00Z"))).toBe("jeudi 31 décembre");
  });
  it("ne dit rien en journée", () => {
    expect(kioskEveLabel(new Date("2026-12-23T04:00:00Z"))).toBeNull();
    expect(kioskEveLabel(new Date("2026-12-23T22:30:00Z"))).toBeNull();
  });
});

describe("écart autour de 5 h, début de la journée de service (C02-021)", () => {
  it.each([
    ["05:30", "04:55", -35],
    ["04:45", "05:20", 35],
    ["23:30", "00:20", 50],
    ["00:15", "23:55", -20],
    ["10:00", "23:00", 780],
    ["18:00", "04:00", 600],
    ["10:00", "10:07", 7],
  ])("prévu %s, arrivé %s : %i min", (planned, actual, gap) => {
    expect(minutesApart(planned, actual)).toBe(gap);
  });
});
