/** Tour 81 : un mot de passe posé par AltairPDF s'ouvre partout. */
import { describe, expect, it } from "vitest";
import { newPassword } from "@/lib/pdf-engine/parse";

describe("nouveau mot de passe d'un PDF", () => {
  it.each(["Clé-été-2026!", "p@ss \"mot\" $HOME 'x'", "L’Été à 12,50 €", "Ŝéçrèt—日本-42", "12345678"])(
    "« %s » accepté tel quel",
    (typed) => expect(newPassword(typed)).toEqual({ password: typed, refused: null }),
  );
  it("accent écrit à part, comme dans un texte copié : réuni à sa lettre", () => {
    expect(newPassword("e\u0301te\u0301-2026")).toEqual({ password: "été-2026", refused: null });
  });
  it.each([
    ["terrasse-12m²", "« ² »"],
    ["suite et fin…", "« … »"],
    ["bonjour\u00a0Paris", "un espace ou un signe invisible"],
    ["bonjour\u200bParis", "un espace ou un signe invisible"],
    ["restaurant🍕", "« 🍕 »"],
  ])("%s : refusé, le signe est nommé", (typed, named) => {
    expect(newPassword(typed).refused).toContain(`${named} n'est pas compris`);
  });
  it("trop court, trop long, sur deux lignes", () => {
    expect(newPassword("court").refused).toContain("8 caractères");
    expect(newPassword("é".repeat(70)).refused).toContain("127 caractères");
    expect(newPassword("deux\nlignes").refused).toContain("retours à la ligne");
  });
});
