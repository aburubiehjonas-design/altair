import { describe, expect, it } from "vitest";
import {
  compareWithPlan,
  dueMinutes,
  farFromPlan,
  lateLabel,
  phoneNext,
  planGaps,
  resolvePunchDay,
  startsSoon,
  stillWorking,
  type ClockEventLite,
  type ClockSession,
} from "@/lib/team/clock";
import { emargementStatus, kioskStatus, missedShift, suggestReal } from "@/lib/team/emargement";

// Appli Pointeuse, tour 18 : boulangerie et petits déjeuners, services de 4 h 30 ou 5 h.
const D = "2026-11-24",
  VEILLE = "2026-11-23";
const a = (hhmm: string, day = D) => new Date(`${day}T${hhmm}:00+01:00`);
const shift = (startTime: string, endTime: string) => ({ id: startTime, startTime, endTime, breakMinutes: 0 });
const periode = (start: Date, end: Date | null): ClockSession => ({
  start,
  end,
  breakMinutes: 0,
  openBreak: false,
  breaks: [],
  workedMinutes: end ? (end.getTime() - start.getTime()) / 60_000 : null,
});
const tot = [shift("04:30", "12:00")];

describe("service qui commence avant 5 h", () => {
  it("personne n'est venu : en retard pendant le service, pas pointé après", () => {
    const etat = (h: string) => kioskStatus({ shifts: tot, last: null, now: a(h), day: D });
    expect([etat("04:20"), etat("04:50"), etat("08:00"), etat("13:00")]).toEqual([
      "a_venir",
      "en_retard",
      "en_retard",
      "absent",
    ]);
    expect(missedShift({ shifts: tot, last: null, now: a("13:00"), day: D })).toBe("04:30");
    expect(compareWithPlan(tot, [], a("08:00"), D)).toEqual(["Pas de pointage (prévu à 04:30)"]);
    expect(lateLabel(planGaps(tot, [], a("08:00"), D))).toBe("En retard");
    expect(lateLabel(planGaps(tot, [], a("13:00"), D))).toBe("Pas pointé");
    const ligne = (h: string) =>
      emargementStatus({
        shift: tot[0]!,
        validated: false,
        noShow: false,
        sessions: [],
        day: D,
        today: D,
        now: a(h),
      });
    expect([ligne("08:00"), ligne("13:00")]).toEqual(["en_retard", "a_traiter"]);
  });

  it("venu à l'heure : aucun écart, heures proposées sans avertissement, temps dû compté", () => {
    const fait = [periode(a("04:28"), a("12:02"))];
    expect(compareWithPlan(tot, fait, a("13:00"), D)).toEqual([]);
    expect(suggestReal(tot[0]!, fait, D)).toMatchObject({ start: "04:28", end: "12:02" });
    expect(suggestReal(tot[0]!, fait, D)?.farFromPlan).toBeUndefined();
    expect(dueMinutes(tot, D, a("08:00"))).toBe(450);
    expect(stillWorking([periode(a("04:28"), null)], tot, D, a("11:00"))).toBe(true);
    expect(stillWorking([periode(a("04:28"), null)], tot, D, a("13:30"))).toBe(false);
  });
});

describe("arrivée juste avant 5 h pour un service de 5 h", () => {
  const cinq = [shift("05:00", "13:00")];
  it("cinq minutes d'avance ne sont pas 1 435 minutes de retard", () => {
    expect(compareWithPlan(cinq, [periode(a("04:55"), a("13:00"))], a("14:00"), D)).toEqual([]);
    expect(planGaps(cinq, [periode(a("04:55"), a("13:00"))], a("14:00"), D).lateMinutes).toBe(-5);
    expect(farFromPlan(cinq, [periode(a("04:55"), a("13:00"))], D)).toEqual([]);
  });
  it("coupure : la période du matin va au service du matin", () => {
    const deux = [...cinq, shift("18:00", "23:00")];
    expect(
      compareWithPlan(deux, [periode(a("04:55"), a("13:00")), periode(a("18:00"), a("23:00"))], a("23:30"), D),
    ).toEqual([]);
  });
  it("une nuit de la veille qui finit à 4 h 30 garde sa mesure", () => {
    const nuit = [shift("20:00", "04:30")];
    const faite = [periode(a("20:00", VEILLE), a("04:30"))];
    expect(compareWithPlan(nuit, faite, a("04:40"), VEILLE)).toEqual([]);
    expect(kioskStatus({ shifts: nuit, last: null, now: a("03:30"), day: VEILLE })).toBe("en_retard");
  });
});

describe("journée proposée à qui ouvre ce matin", () => {
  const lire = (l: Record<string, ClockEventLite>) => (d: string) => l[d] ?? null;
  it("reconnaît le service qui commence bientôt", () => {
    expect(startsSoon("04:30", a("04:20"))).toBe(true);
    expect(startsSoon("05:00", a("04:55"))).toBe(true);
    expect(startsSoon("10:00", a("04:55"))).toBe(false);
    expect(startsSoon("00:30", a("04:55"))).toBe(false);
  });
  it("ouvre la journée du matin, sauf service d'hier encore ouvert : les deux gestes sont alors proposés", () => {
    const fini = lire({ [VEILLE]: { kind: "out", at: a("22:00", VEILLE) } });
    const ouvert = lire({ [VEILLE]: { kind: "in", at: a("14:00", VEILLE) } });
    expect(resolvePunchDay(a("04:25"), null, fini, true)).toBe(D);
    expect(resolvePunchDay(a("04:25"), null, fini)).toBe(VEILLE);
    expect(resolvePunchDay(a("04:25"), null, ouvert, true)).toBe(VEILLE);
    expect(resolvePunchDay(a("04:25"), "in", ouvert, true)).toBe(D);
    expect(resolvePunchDay(a("04:25"), "out", ouvert, true)).toBe(VEILLE);
    expect(phoneNext("in", VEILLE, a("04:25"), true)).toEqual({ next: ["break_start", "out", "in"], eve: true });
    expect(phoneNext("in", VEILLE, a("04:25")).eve).toBe(false);
    expect(phoneNext("in", D, a("04:45"), true).eve).toBe(false);
  });
});
