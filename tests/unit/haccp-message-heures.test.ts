import { describe, expect, it } from "vitest";
import { avisHeures, messageHeures, readingSlots } from "@/lib/haccp/now";

describe("réponse à l'enregistrement des heures de relevé (C07-177)", () => {
  it("assez d'heures : un simple « Enregistré. »", () => {
    expect(messageHeures(["11:00", "22:45", "", ""], [2, 1])).toBe("Enregistré.");
    expect(messageHeures(["10:00"], [])).toBe("Enregistré.");
  });
  it("aucune heure : dit celles qu'ALTAIR garde", () => {
    expect(messageHeures(["", "", "", ""], [2])).toMatch(/Sans heure choisie.*11\sh\s00, 19\sh\s00/);
  });
  it("trop peu d'heures : dit que l'heure saisie ne compte pas pour cet équipement, comme le fait readingSlots", () => {
    expect(readingSlots(["10:00"], 2)).toEqual(["11:00", "19:00"]);
    expect(messageHeures(["10:00"], [1, 2])).toMatch(/demande 2 relevés par jour.*11\sh\s00, 19\sh\s00/);
    // Un doublon ne compte qu'une fois.
    expect(messageHeures(["10:00", "10:00"], [2])).toContain("demande 2 relevés");
  });
});

describe("heure réglée qui ne sert à rien (C07-205)", () => {
  it("trois heures pour des équipements à deux relevés : celle du milieu est nommée", () => {
    expect(readingSlots(["10:00", "15:00", "22:00"], 2)).toEqual(["10:00", "22:00"]);
    expect(messageHeures(["10:00", "15:00", "22:00"], [2, 2])).toMatch(/Enregistré, mais.*15\sh\s00/);
    expect(avisHeures(["10:00", "15:00", "22:00"], [2])).toMatch(/15\sh\s00.*Équipements/);
  });
  it("un seul équipement qui s'en sert suffit ; sans équipement, rien à dire", () => {
    expect(avisHeures(["10:00", "15:00", "22:00"], [2, 3])).toBeNull();
    expect(avisHeures(["10:00", "15:00"], [])).toBeNull();
    expect(avisHeures([], [2])).toBeNull();
  });
});
