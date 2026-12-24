import { describe, expect, it } from "vitest";
import { equipeDansHaccp, sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { viewFor } from "@/lib/modules/packs";

const seul = viewFor(["haccp"]);
const complet = viewFor(["haccp", "rh", "achats"]);

describe("appli HACCP, tour 27 : restaurant qui n'a que le HACCP", () => {
  it("l'équipe se tient dans le HACCP seulement quand la page Équipe est fermée", () => {
    expect(equipeDansHaccp(seul)).toBe(true);
    expect(equipeDansHaccp(viewFor(["haccp", "achats"]))).toBe(true);
    expect(equipeDansHaccp(complet)).toBe(false);
  });

  it("n'envoie jamais vers une page que la personne ne peut pas ouvrir", () => {
    expect(sansFicheTechnique(seul, false)).toContain("module Achats");
    expect(sansFicheTechnique(seul, true)).not.toContain("Demandez");
    expect(sansFicheTechnique(complet, true)).toContain("responsable");
    expect(sansFicheTechnique(complet, false)).toContain("Menus");
  });
});
