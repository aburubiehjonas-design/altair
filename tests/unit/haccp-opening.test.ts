import { describe, expect, it } from "vitest";
import {
  addClosure,
  addOpenDay,
  closureDaysBetween,
  closureTooFar,
  openFromSettings,
  rangerFermetures,
} from "@/lib/haccp/opening";
import { WEEKLY_LIMITS, cleaningForgotten, freshness } from "@/lib/haccp/rules";

describe("Jours d'ouverture HACCP (H-06)", () => {
  it("sans réglage : on suit le planning", () => {
    expect(openFromSettings(null, "2026-12-14")).toBeNull();
    expect(openFromSettings({ closed: null, openOn: null }, "2026-12-14")).toBeNull();
  });
  it("jours fixes : fermé le lundi (0), ouvert le mardi", () => {
    const st = { closed: [0, 6], openOn: null };
    expect(openFromSettings(st, "2026-12-14")).toBe(false); // lundi
    expect(openFromSettings(st, "2026-12-15")).toBe(true); // mardi
    expect(openFromSettings(st, "2026-12-20")).toBe(false); // dimanche
  });
  it("« On est ouvert » du jour l'emporte, seulement ce jour-là", () => {
    expect(openFromSettings({ closed: [0], openOn: "2026-12-14" }, "2026-12-14")).toBe(true);
    expect(openFromSettings({ closed: null, openOn: "2026-12-14" }, "2026-12-14")).toBe(true);
    expect(openFromSettings({ closed: null, openOn: "2026-12-13" }, "2026-12-14")).toBeNull();
  });
  it("HACCP-01 : une fermeture exceptionnelle ferme ses jours, « On est ouvert » la rouvre", () => {
    const st = {
      closed: null,
      openDays: ["2026-08-15"],
      closures: [{ from: "2026-08-03", to: "2026-08-23", label: null }],
    };
    expect(openFromSettings(st, "2026-08-03")).toBe(false);
    expect(openFromSettings(st, "2026-08-23")).toBe(false);
    expect(openFromSettings(st, "2026-08-15")).toBe(true);
    expect(openFromSettings(st, "2026-08-24")).toBeNull();
  });
  it("HACCP-02 : les jours rouverts s'ajoutent sans s'écraser", () => {
    expect(addOpenDay(addOpenDay([], "2026-12-07"), "2026-12-14")).toEqual(["2026-12-07", "2026-12-14"]);
    expect(addOpenDay(["2026-12-07"], "2026-12-07")).toEqual(["2026-12-07"]);
  });
  it("fermetures : dates valides, sans chevauchement, 3 mois au plus", () => {
    const a = addClosure([], { from: "2026-08-03", to: "2026-08-23", label: "  Congés " });
    expect(a).toEqual([{ from: "2026-08-03", to: "2026-08-23", label: "Congés" }]);
    expect(() => addClosure(a, { from: "2026-08-20", to: "2026-08-25", label: null })).toThrow(/chevauche/);
    expect(() => addClosure([], { from: "2026-08-03", to: "2026-08-01", label: null })).toThrow(/suivre/);
    expect(() => addClosure([], { from: "2026-01-01", to: "2026-06-01", label: null })).toThrow(/Trois mois/);
    expect(addClosure(a, { from: "2026-05-01", to: "2026-05-01", label: null })[0]!.from).toBe("2026-05-01");
  });
  it("C01-355 : au retour des congés, seuls les jours d'activité comptent", () => {
    const st = {
      openDays: ["2026-08-15"],
      closures: [{ from: "2026-08-03", to: "2026-08-23", label: null }],
    };
    const between = (a: string, b: string) => closureDaysBetween(st, a, b);
    expect(between("2026-08-02", "2026-08-25")).toBe(20); // 21 jours, dont un finalement ouvert
    expect(between("2026-08-20", "2026-08-22")).toBe(1);
    expect(between("2026-08-25", "2026-08-25")).toBe(0);
    expect(closureDaysBetween(null, "2026-08-02", "2026-08-25")).toBe(0);
    expect(cleaningForgotten("semaine", "2026-08-01", "2026-01-01", "2026-08-25")).toBe(true);
    expect(cleaningForgotten("semaine", "2026-08-01", "2026-01-01", "2026-08-25", between)).toBe(false);
    expect(cleaningForgotten("semaine", "2026-07-20", "2026-01-01", "2026-08-25", between)).toBe(true);
  });
  it("C01-356 : un repos de deux jours ne met pas un registre en retard ; les huiles se jugent à la semaine", () => {
    const samedi = new Date("2026-12-19T21:00:00Z"),
      mardi = new Date("2026-12-22T09:00:00Z");
    expect(freshness(samedi, mardi)).toBe("late");
    expect(freshness(samedi, mardi, 2)).toBe("ok");
    expect(freshness(new Date("2026-12-16T09:00:00Z"), mardi, 0, WEEKLY_LIMITS)).toBe("ok");
    expect(freshness(new Date("2026-12-10T09:00:00Z"), mardi, 0, WEEKLY_LIMITS)).toBe("late");
  });
});

it("une année mal tapée ne note pas une fermeture introuvable (C01-518)", () => {
  expect(closureTooFar("1990-02-10", "2026-12-28")).toBe(true);
  expect(closureTooFar("2062-02-10", "2026-12-28")).toBe(true);
  expect(closureTooFar("2025-08-01", "2026-12-28")).toBe(false);
  expect(closureTooFar("2027-08-01", "2026-12-28")).toBe(false);
});

describe("liste des fermetures dans les réglages (C07-313)", () => {
  it("à venir d'abord, passées à part, celle du jour encore en cours", () => {
    const f = (from: string, to: string) => ({ from, to, label: null });
    const r = rangerFermetures(
      [
        f("2026-08-01", "2026-08-20"),
        f("2027-02-01", "2027-02-07"),
        f("2026-12-24", "2027-01-02"),
        f("2025-08-01", "2025-08-20"),
      ],
      "2027-01-02",
    );
    expect(r.aVenir.map((c) => c.from)).toEqual(["2026-12-24", "2027-02-01"]);
    expect(r.passees.map((c) => c.from)).toEqual(["2026-08-01", "2025-08-01"]);
  });
});
