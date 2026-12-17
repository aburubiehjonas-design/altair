import { describe, expect, it } from "vitest";
import { paidAbsenceTenths } from "@/lib/team/hour-bank-absences";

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
