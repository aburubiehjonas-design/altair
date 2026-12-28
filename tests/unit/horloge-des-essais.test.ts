import { describe, expect, it } from "vitest";
import { aLaDate } from "../aides/horloge";
import { todayParis } from "@/lib/web/scope";

describe("horloge des essais (C12-317)", () => {
  it("l'essai tourne au jour demandé, puis retrouve la vraie heure", async () => {
    const vraie = Date.now();
    const rendre = aLaDate("2027-03-12T11:00:00Z");
    try {
      expect(todayParis()).toBe("2027-03-12");
      expect(new Date().toISOString()).toMatch(/^2027-03-12T11:00:/);
      // Une date précise reste elle-même, et reste une date pour le pilote de la base.
      const d = new Date("2026-01-02T03:04:05Z");
      expect(d.toISOString()).toBe("2026-01-02T03:04:05.000Z");
      expect(d instanceof Date).toBe(true);
      expect(new Date(2026, 0, 2).getDate()).toBe(2);
      // Le temps avance encore.
      const debut = Date.now();
      await new Promise((fin) => setTimeout(fin, 20));
      expect(Date.now()).toBeGreaterThan(debut);
    } finally {
      rendre();
    }
    expect(Math.abs(Date.now() - vraie)).toBeLessThan(60_000);
  });
  it("une date illisible est refusée", () => expect(() => aLaDate("demain")).toThrow("Date illisible"));
});
