import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defilementUtile } from "@/lib/web/reponse-visible";

/** Réponse d'un formulaire cachée sous la barre du bas du téléphone (audit 360°, chantier 11, lot 19). */
describe("réponse d'un formulaire à l'écran", () => {
  const ecran = { haut: 64, bas: 784 };
  it("ne bouge pas quand la réponse se voit", () => {
    expect(defilementUtile({ top: 300, bottom: 360 }, ecran)).toBe(0);
  });
  it("monte juste assez quand elle est sous la barre du bas", () => {
    expect(defilementUtile({ top: 775, bottom: 835 }, ecran)).toBe(63);
  });
  it("redescend quand elle est sous l'en-tête", () => {
    expect(defilementUtile({ top: 20, bottom: 80 }, ecran)).toBe(-56);
  });
  it("montre le début d'une réponse plus haute que l'écran", () => {
    expect(defilementUtile({ top: 700, bottom: 1700 }, ecran)).toBe(624);
  });
  it("vaut pour toutes les pages de l'application", () => {
    expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain("<ShowReply />");
  });
});
