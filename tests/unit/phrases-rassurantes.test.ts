/** C11-092 : une phrase qui rassure (« tout le monde est arrivé ») ne s'affiche pas quand rien n'est encore connu. */
import { describe, expect, it } from "vitest";
import { kioskNobodyMissing, kioskStatus } from "@/lib/team/emargement";

const matin = new Date("2026-12-26T07:50:00Z"); // 8 h 50 à Paris
const service = [{ id: "s1", startTime: "10:00", endTime: "14:30", breakMinutes: 0 }];

describe("borne : personne ne manque", () => {
  it("avant le premier service, personne n'est encore attendu", () => {
    const st = kioskStatus({ shifts: service, last: null, now: matin });
    expect(st).toBe("a_venir");
    expect(kioskNobodyMissing([st, st])).toBe("Personne n'est attendu pour l'instant.");
  });
  it("dès que l'équipe attendue a pointé, elle est dite arrivée", () => {
    expect(kioskNobodyMissing(["en_cours", "a_venir"])).toBe("Tout le monde attendu est arrivé.");
  });
  it("sans shift ce jour-là, personne n'est prévu", () => {
    expect(kioskNobodyMissing([])).toBe("Personne n'est prévu aujourd'hui.");
  });
});
