import { describe, expect, it } from "vitest";
import { forgottenDate, type ClockEventLite, type ClockKind } from "@/lib/team/clock";

const D = "2026-11-24",
  APRES = "2026-11-25",
  VEILLE = "2026-11-23";
const e = (kind: ClockKind, iso: string): ClockEventLite => ({ kind, at: new Date(`${iso}:00+01:00`) });

describe("jour d'une heure dite après coup (appli Pointeuse, tour 17)", () => {
  const soir = e("in", `${D}T20:00`);
  it("départ ou pause du petit matin d'une nuit de travail : le lendemain", () => {
    expect(forgottenDate(D, "06:00", "out", [soir])).toBe(APRES);
    expect(forgottenDate(D, "05:30", "break_start", [soir])).toBe(APRES);
    // Pause oubliée au milieu d'une nuit déjà terminée.
    const nuit = [soir, e("break_start", `${APRES}T02:00`), e("out", `${APRES}T07:00`)];
    expect(forgottenDate(D, "05:10", "break_end", nuit)).toBe(APRES);
  });
  it("coupure puis nuit : la durée part de la dernière arrivée, pas du midi", () => {
    const midi = [e("in", `${D}T11:00`), e("out", `${D}T15:00`)];
    expect(forgottenDate(D, "06:00", "out", [...midi, soir])).toBe(APRES);
    expect(forgottenDate(D, "06:00", "out", midi)).toBe(D);
  });
  it("matin oublié d'une coupure : jamais rangé après le service du soir", () => {
    expect(forgottenDate(D, "11:00", "out", [soir])).toBe(D);
    expect(forgottenDate(D, "08:00", "out", [soir], { now: new Date(`${D}T22:00:00+01:00`) })).toBe(D);
  });
  it("le reste ne bouge pas", () => {
    // Avant 5 h, `parisCandidates` passe déjà au lendemain.
    expect(forgottenDate(D, "02:00", "out", [soir])).toBe(D);
    expect(forgottenDate(D, "15:00", "out", [e("in", `${D}T10:00`)])).toBe(D);
    expect(forgottenDate(D, "09:30", "out", [e("in", `${D}T06:00`)])).toBe(D);
    // Coupure : le matin oublié est saisi alors que le soir est complet.
    expect(forgottenDate(D, "10:30", "out", [soir, e("out", `${D}T23:00`)])).toBe(D);
    expect(forgottenDate(D, "14:00", "out", [soir])).toBe(D);
    expect(forgottenDate(D, "09:00", "out", [])).toBe(D);
    expect(forgottenDate(D, "11:00", "out", [e("in", `${D}T18:00`)])).toBe(D);
  });
  it("arrivée avant 5 h : le jour même pour une ouverture, sinon la nuit d'après", () => {
    expect(forgottenDate(D, "04:30", "in", [e("out", `${D}T12:00`)])).toBe(VEILLE);
    expect(forgottenDate(D, "04:30", "in", [], { opener: true })).toBe(VEILLE);
    expect(forgottenDate(D, "04:30", "in", [])).toBe(D);
    expect(forgottenDate(D, "01:00", "in", [e("out", `${D}T12:00`)])).toBe(D);
    expect(forgottenDate(D, "04:30", "in", [soir, e("out", `${D}T23:00`)])).toBe(D);
  });
});
