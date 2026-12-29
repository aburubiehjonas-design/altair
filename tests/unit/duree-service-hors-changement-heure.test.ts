import { describe, expect, it } from "vitest";
import { elapsedSpanMinutes, parisWall } from "@/lib/team/heures-murales";

/** C10-165 : hors week-end de changement d'heure, la durée ne passe plus par les fuseaux. Elle doit rester la même. */
describe("durée d'un service daté", () => {
  it("tous les jours de 1996 à 2040 : égale à la différence des deux instants de Paris", () => {
    const services = [
      ["09:00", "15:00"],
      ["18:30", "00:00"],
      ["22:00", "06:15"],
      ["00:00", "00:00"],
      ["01:30", "03:30"],
    ] as const;
    const ecarts: string[] = [];
    for (let t = Date.UTC(1996, 0, 1); t < Date.UTC(2041, 0, 1); t += 86_400_000) {
      const jour = new Date(t).toISOString().slice(0, 10);
      for (const [debut, fin] of services) {
        const attendu = (parisWall(jour, fin, fin <= debut ? 1 : 0) - parisWall(jour, debut, 0)) / 60_000;
        if (elapsedSpanMinutes(jour, debut, fin) !== attendu) ecarts.push(`${jour} ${debut}-${fin}`);
      }
    }
    expect(ecarts).toEqual([]);
  });

  it("instants de Paris : été, hiver et bornes du changement d'heure", () => {
    expect(new Date(parisWall("2026-07-14", "12:00", 0)).toISOString()).toBe("2026-07-14T10:00:00.000Z");
    expect(new Date(parisWall("2026-01-14", "12:00", 0)).toISOString()).toBe("2026-01-14T11:00:00.000Z");
    expect(new Date(parisWall("2026-03-29", "03:00", 0)).toISOString()).toBe("2026-03-29T01:00:00.000Z");
    expect(new Date(parisWall("2027-03-28", "03:00", 0)).toISOString()).toBe("2027-03-28T01:00:00.000Z");
  });
});
