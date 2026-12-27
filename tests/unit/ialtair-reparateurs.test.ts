import { describe, expect, it } from "vitest";
import {
  demandeReparateur,
  hotteNettoyee,
  metierDemande,
  prestatairesDemandes,
  regleReparateur,
  societesNommees,
} from "@/lib/ialtair/reparateurs";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { materielDemande } from "@/lib/services/steering/ialtair-materiel";

const n = normaliser;
describe("dépanneurs, devis et hotte demandés à IA.LTAIR (C06-243 à C06-248)", () => {
  it.each([
    ["Donne-moi le numéro de Froid Fictif", "numero"],
    ["Quand est venu Air Fictif ?", "venu"],
    ["Combien on a payé Air Fictif ?", "paye"],
    ["Quand livre Froid Fictif ?", null],
    ["Quel est l'IBAN de Froid Fictif ?", null],
    ["Quand revient Air Fictif ?", null],
  ])("%s", (q, attendu) => expect(demandeReparateur(n(q))).toBe(attendu));

  it("reconnaît une société par son nom entier, la plus précise d'abord", () => {
    const noms = ["Froid", "SARL Froid Fictif", "Air Fictif", "AB"];
    expect(societesNommees("le numero de froid fictif", noms)).toEqual(["SARL Froid Fictif"]);
    expect(societesNommees("la chambre froide est chaude", noms)).toEqual([]);
    expect(societesNommees("fictif", noms)).toEqual([]);
  });
  it("métier, liste et hotte, sans prendre les questions voisines", () => {
    expect(metierDemande(n("Quel est mon frigoriste ?"))).toEqual({ code: "froid", dit: "frigoriste" });
    expect(metierDemande(n("Quel est le prix d'un plombier ?"))).toBeNull();
    expect(prestatairesDemandes(n("Liste des prestataires"))).toBe(true);
    expect(prestatairesDemandes(n("Quels prestataires je dois payer ?"))).toBe(false);
    for (const q of ["Quand la hotte a été dégraissée ?", "La hotte est à jour ?", "Qui a nettoyé la hotte ?"])
      expect(hotteNettoyee(n(q)), q).toBe(true);
    for (const q of ["Qui a nettoyé la hotte hier ?", "Qui doit nettoyer la hotte ?", "Comment nettoyer la hotte ?"])
      expect(hotteNettoyee(n(q)), q).toBe(false);
  });
  it("conseils sans donnée, jamais pour un fournisseur", () => {
    expect(regleReparateur(n("Le réparateur ne vient pas"))?.titre).toBe("Le réparateur ne vient pas");
    expect(regleReparateur(n("Le réparateur m'a fait une facture trop chère"))?.titre).toBe(
      "Une facture de réparation trop élevée",
    );
    expect(regleReparateur(n("La facture du fournisseur est trop chère"))).toBeNull();
    expect(regleReparateur(n("Le réparateur est venu"))).toBeNull();
  });
  it("contrat d'entretien, pannes passées, réparer ou remplacer", () => {
    const hotte = regleSecurite(n("Contrat d'entretien pour la hotte, c'est obligatoire ?"))!;
    expect(hotte.texte).toMatch(/^Le contrôle est attendu dans un restaurant, avec ou sans contrat/);
    expect(hotte.texte).toContain("GC 21");
    expect(regleSecurite(n("Quels contrôles sont obligatoires ?"))).toBeNull();
    const quoi = (q: string) => materielDemande(n(q))?.quoi ?? null;
    expect(quoi("Quelles pannes ce mois-ci ?")).toBe("historique");
    expect(quoi("Historique des pannes du four")).toBe("historique");
    expect(quoi("Quels équipements coûtent le plus cher ?")).toBe("cout");
    expect(quoi("Dois-je faire réparer ou remplacer le four ?")).toBe("remplacer");
    expect(quoi("Quelles pannes en cours ?")).toBeNull();
  });
});
