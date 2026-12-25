import { describe, expect, it } from "vitest";
import { enChiffres } from "@/lib/ialtair/nombres";

/** Nombres en lettres devant une unité (audit 360°, CA15-78). */
describe("enChiffres", () => {
  it.each([
    ["fermer quinze jours en aout", "fermer 15 jours en aout"],
    ["vingt et un jours", "21 jours"],
    ["dix sept couverts", "17 couverts"],
    ["soixante dix euros", "70 euros"],
    ["cinq kilos a 180 g", "5 kilos a 180 g"],
    ["une semaine", "une semaine"],
    ["les deux serveurs", "les deux serveurs"],
    ["le neuf novembre", "le neuf novembre"],
  ])("%s", (texte, attendu) => expect(enChiffres(texte)).toBe(attendu));
});
