import { describe, expect, it } from "vitest";
import { RETENTION_GROUPS, RETENTION_RULES } from "@/lib/privacy/retention";
import { initiales } from "@/lib/format/initiales";

// Audit 360° chantier 07, tour 38 : affichage des pages Réglages.
describe("Durées de conservation rangées par sujet", () => {
  it("chaque règle est dans un seul groupe : aucune ne disparaît de l'écran", () => {
    const rangees = RETENTION_GROUPS.flatMap((g) => g.keys);
    expect([...rangees].sort()).toEqual(RETENTION_RULES.map((r) => r.key).sort());
  });
});

describe("Initiales d'une personne", () => {
  it.each([
    ["Léa Martin", "LM"],
    ["Jean-Paul Martin", "JM"],
    ["émile", "É"],
    ["Marie de la Tour", "MD"],
    ["- 12 ;", "?"],
    ["", "?"],
  ])("%s donne %s", (nom, attendu) => expect(initiales(nom)).toBe(attendu));
});
