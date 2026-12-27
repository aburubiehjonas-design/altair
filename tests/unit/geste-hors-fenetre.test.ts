import { describe, expect, it } from "vitest";
import { clicVenuDuContenu } from "@/lib/web/geste-hors-fenetre";

type Faux = { matches: (s: string) => boolean; contains: (x: unknown) => boolean };
const element = (selecteur: string | null, enfants: unknown[] = []): Faux => {
  const moi: Faux = {
    matches: (s) => !!selecteur && s.split(", ").includes(selecteur),
    contains: (x) => x === moi || enfants.includes(x),
  };
  return moi;
};
const juge = (depart: Faux | null, cible: Faux) =>
  clicVenuDuContenu(depart as unknown as EventTarget | null, cible as unknown as EventTarget);

/** Une sélection de texte qui finit à côté de la fenêtre ne la ferme plus (C14-210). */
describe("clic sur le voile d'une fenêtre", () => {
  const champ = element(null);
  it("appui dans un champ, relâché à côté : ce n'est pas une fermeture", () => {
    expect(juge(champ, element("dialog", [champ]))).toBe(true);
    expect(juge(champ, element('[role="dialog"]', [champ]))).toBe(true);
  });
  it("vrai clic à côté, bouton de la fenêtre ou clavier : rien ne change", () => {
    const fenetre = element("dialog", [champ]);
    expect(juge(fenetre, fenetre)).toBe(false);
    expect(juge(champ, champ)).toBe(false);
    expect(juge(null, fenetre)).toBe(false);
    expect(juge(champ, element("dialog"))).toBe(false);
  });
});
