import { describe, expect, it } from "vitest";
import { registreDemande } from "@/lib/ialtair/registres";
import { normaliser } from "@/lib/ialtair/texte";

const lu = (q: string) => registreDemande(normaliser(q));

describe("IA.LTAIR : questions sur un registre HACCP (tour 132)", () => {
  it.each([
    ["Combien d'écarts sont ouverts ?", "ecarts"],
    ["Quelles actions correctives restent à traiter ?", "ecarts"],
    ["Quels produits périment aujourd'hui ?", "entames"],
    ["Quelles préparations sont à jeter ?", "entames"],
    ["Quels refroidissements sont en cours ?", "refroidissements"],
    ["Quelles livraisons ont été refusées ?", "refusees"],
    ["Le nettoyage est-il fait ?", "nettoyage"],
    ["Quels nettoyages restent à faire ?", "nettoyage"],
    ["montre-moi les relevés d'hier", "releves"],
    ["les relevés de température de lundi", "releves"],
  ])("%s", (q, attendu) => expect(lu(q)).toBe(attendu));

  it.each([
    "Quels sont les écarts de caisse ?",
    "Que faire si une livraison est refusée ?",
    "Comment faire un refroidissement ?",
    "Combien de temps dure un refroidissement ?",
    "Puis-je servir un produit périmé ?",
    "Quand a été fait le dernier nettoyage de la hotte ?",
    "Qui a fait le nettoyage ?",
    "Les relevés bancaires de novembre",
    "Quels relevés manquent hier ?",
    "Quelle température dans le frigo hier ?",
    "Quels produits se vendent le mieux ?",
    "C'est quoi une action corrective ?",
  ])("laisse aux autres sujets : %s", (q) => expect(lu(q)).toBeNull());
});
