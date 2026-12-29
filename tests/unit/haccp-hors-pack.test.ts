import { describe, expect, it } from "vitest";
import { conseilContrat, equipeDansHaccp, sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { pathHidden, viewFor } from "@/lib/modules/packs";

const seul = viewFor(["haccp"]);
const complet = viewFor(["haccp", "rh", "achats"]);

describe("appli HACCP, tour 27 : restaurant qui n'a que le HACCP", () => {
  it("l'équipe se tient dans le HACCP seulement quand la page Équipe est fermée", () => {
    expect(equipeDansHaccp(seul)).toBe(true);
    expect(equipeDansHaccp(viewFor(["haccp", "achats"]))).toBe(true);
    expect(equipeDansHaccp(complet)).toBe(false);
  });

  it("n'envoie jamais vers une page que la personne ne peut pas ouvrir", () => {
    expect(sansFicheTechnique(seul, true)).toContain("module Achats");
    expect(sansFicheTechnique(seul, false)).not.toContain("Demandez");
    expect(sansFicheTechnique(complet, false)).toContain("responsable");
    expect(sansFicheTechnique(complet, true)).toContain("Fiches techniques");
    // Tour 85 : Menus n'existe pas dans l'appli HACCP, la phrase dit où aller.
    expect(sansFicheTechnique(complet, true, true)).toContain("sur le site altair.paris");
    expect(sansFicheTechnique(complet, true)).not.toContain("altair.paris");
  });

  it("le conseil sur le contrat s'adresse à la personne qui peut l'enregistrer (tour 45)", () => {
    for (const cas of ["absent", "bientot", "echu"] as const) {
      expect(conseilContrat(cas, "laboratoire", false)).toContain("votre responsable");
      expect(conseilContrat(cas, "laboratoire", true)).not.toContain("responsable");
    }
    expect(conseilContrat("bientot", "prestataire", true)).toContain("Appelez votre prestataire");
  });

  it("tout le stock suit le module Achats, pas seulement les inventaires (tour 29)", () => {
    for (const p of ["/stocks/pertes", "/stocks/produits/nouveau", "/stocks/dates-limites", "/stocks/inventaires"]) {
      expect(pathHidden(p, seul)).toBe(true);
      expect(pathHidden(p, complet)).toBe(false);
    }
    // Adresse d'envoi des e-mails : proposée à toutes les offres dans Administration.
    expect(pathHidden("/equipe/emails", seul)).toBe(false);
  });
});
