import { describe, expect, it } from "vitest";
import { forgotOut, type ClockEventLite, type ClockKind } from "@/lib/team/clock";

// Appli Pointeuse, tour 28 : la feuille d'un jour passé affichait encore « Présent » pour un départ oublié.
const D = "2026-11-24",
  APRES = "2026-11-25";
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const ev = (...x: [ClockKind, Date][]): ClockEventLite[] => x.map(([kind, when]) => ({ kind, at: when }));
const midi = [{ startTime: "11:00", endTime: "15:00", breakMinutes: 0 }];
const nuit = [{ startTime: "21:00", endTime: "07:00", breakMinutes: 0 }];

describe("départ oublié sur une journée passée", () => {
  it("le lendemain, une arrivée ou une pause sans départ est un oubli", () => {
    expect(forgotOut(ev(["in", at(D, "11:00")]), midi, D, at(APRES, "10:00"))).toBe(true);
    expect(forgotOut(ev(["in", at(D, "11:00")], ["break_start", at(D, "13:00")]), midi, D, at(APRES, "10:00"))).toBe(
      true,
    );
  });

  it("le jour même, la personne est peut-être encore là", () => {
    expect(forgotOut(ev(["in", at(D, "11:00")]), midi, D, at(D, "22:00"))).toBe(false);
    // Avant 5 h, c'est encore la même journée de service.
    expect(forgotOut(ev(["in", at(D, "20:00")]), [], D, at(APRES, "04:30"))).toBe(false);
  });

  it("un service de nuit encore en cours après 5 h reste présent, puis devient un oubli", () => {
    const e = ev(["in", at(D, "21:00")]);
    expect(forgotOut(e, nuit, D, at(APRES, "06:30"))).toBe(false);
    expect(forgotOut(e, nuit, D, at(APRES, "10:00"))).toBe(true);
  });

  it("parti ou jamais venu : rien n'est oublié", () => {
    expect(forgotOut(ev(["in", at(D, "11:00")], ["out", at(D, "15:00")]), midi, D, at(APRES, "10:00"))).toBe(false);
    expect(forgotOut([], midi, D, at(APRES, "10:00"))).toBe(false);
  });
});
