import { expect, it } from "vitest";
import {
  buildSessions,
  compareWithPlan,
  dueMinutes,
  lateLabel,
  parisHHMM,
  planGaps,
  serviceDay,
  startsSoon,
  stillWorking,
  type ClockKind,
} from "@/lib/team/clock";
import {
  emargementStatus,
  forgottenArrival,
  kioskStatus,
  missedShift,
  offPlan,
  suggestReal,
} from "@/lib/team/emargement";

// Appli Pointeuse, tour 20 : le même service, commencé à 3 h ou à 10 h, doit donner les mêmes réponses partout.
const D = "2026-11-24";
type Coup = [ClockKind, number];
const sansHeure = (s: unknown) => JSON.stringify(s).replace(/\d\d:\d\d/g, "HH");

/** Tous les écrans pour un service de `dur` minutes ; pointages et instant en minutes depuis le début prévu. */
function ecrans(start: string, dur: number, coups: Coup[], instant: number) {
  const debut = new Date(`${D}T${start}:00+01:00`).getTime();
  const a = (m: number) => new Date(debut + m * 60_000);
  const shift = { id: "x", startTime: start, endTime: parisHHMM(a(dur)), breakMinutes: 0 };
  const now = a(instant);
  const events = coups.filter(([, m]) => m <= instant).map(([kind, m]) => ({ kind, at: a(m) }));
  const { sessions } = buildSessions(events);
  const vu = { shifts: [shift], last: events.at(-1) ?? null, now, day: D };
  return sansHeure({
    ecarts: compareWithPlan([shift], sessions, now, D),
    retard: lateLabel(planGaps([shift], sessions, now, D)),
    du: dueMinutes([shift], D, now),
    encore: stillWorking(sessions, [shift], D, now),
    borne: kioskStatus(vu),
    manque: missedShift(vu) !== null,
    oubli: forgottenArrival(vu) !== null,
    reel: suggestReal(shift, sessions, D),
    hors: events.map((e) => offPlan(e.kind === "out" ? shift.endTime : start, e.at)),
    ligne: emargementStatus({
      shift,
      validated: false,
      noShow: false,
      sessions,
      day: D,
      today: serviceDay(now),
      now,
    }),
  });
}

it.each(["03:00", "03:10", "04:30", "05:00", "05:10", "07:00", "13:00"])(
  "un service de %s se lit comme un service de 10 h",
  (start) => {
    for (const dur of [240, 420, 600])
      for (const come of [null, -30, -4, 0, 3, 20, 90])
        for (const out of [null, dur - 40, dur, dur + 45, dur + 125])
          for (const instant of [-20, 2, 16, 70, dur - 10, dur + 10, dur + 40, dur + 130]) {
            const coups: Coup[] = come === null ? [] : [["in", come], ...(out ? [["out", out] as Coup] : [])];
            expect(ecrans(start, dur, coups, instant), JSON.stringify({ dur, coups, instant })).toBe(
              ecrans("10:00", dur, coups, instant),
            );
          }
  },
);

it("avant 3 h, seul un service qui commence dans l'heure est une ouverture", () => {
  expect([startsSoon("03:00", "02:50"), startsSoon("04:30", "02:50"), startsSoon("03:00", "01:30")]).toEqual([
    true,
    false,
    false,
  ]);
  expect(startsSoon("05:30", "05:10")).toBe(false);
});
