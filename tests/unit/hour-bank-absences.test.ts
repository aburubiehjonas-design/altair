import { describe, expect, it } from "vitest";
import { contractWeek, paidAbsenceTenths } from "@/lib/team/hour-bank-absences";

const week = (from: string, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), part: "journee" };
  });

describe("absences payées dans la bande d'heures (v0.542, RH-03)", () => {
  it("une semaine complète de congé (lundi → dimanche) vaut exactement la semaine du contrat", () => {
    const t = paidAbsenceTenths(week("2026-12-14", 7));
    expect([...t.values()].reduce((a, b) => a + b, 0)).toBe(10);
    expect(t.has("2026-12-20")).toBe(false); // dimanche
    expect(t.has("2026-12-19")).toBe(false); // 6e jour : au-delà de 5
  });
  it("deux jours d'arrêt = 2/5 ; demi-journées comptées pour moitié", () => {
    expect([...paidAbsenceTenths(week("2026-12-15", 2)).values()]).toEqual([2, 2]);
    expect(paidAbsenceTenths([{ date: "2026-12-16", part: "matin" }]).get("2026-12-16")).toBe(1);
  });
});

describe("base de la semaine jour par jour (audit 360°, C02-027)", () => {
  const days = (weekly: (number | null | undefined)[]) =>
    weekly.map((weeklyMinutes, i) => ({ date: `2026-12-${14 + i}`, weeklyMinutes }));
  const H35 = 35 * 60,
    H42 = 42 * 60;
  it("avenant de 35 h à 42 h le jeudi : 3 jours à 35 h et 4 jours à 42 h", () => {
    const w = contractWeek(days([H35, H35, H35, H42, H42, H42, H42]));
    expect(w.base).toBe(39 * 60);
    expect(w.credit("2026-12-15", 2)).toBe(7 * 60);
    expect(w.credit("2026-12-18", 2)).toBe(8.4 * 60);
  });
  it("semaine entière inchangée, embauche en cours de semaine au prorata, jour hors contrat sans crédit", () => {
    expect(contractWeek(days(Array(7).fill(H35))).base).toBe(H35);
    const w = contractWeek(days([undefined, undefined, undefined, undefined, undefined, H35, H35]));
    expect(w.base).toBe(10 * 60);
    expect(w.credit("2026-12-14", 2)).toBe(0);
  });
  it("contrat sans durée : jours à part, aucune base inventée", () => {
    const w = contractWeek(days(Array(7).fill(null)));
    expect(w.base).toBeNull();
    expect(w.unknown.size).toBe(7);
  });
});
