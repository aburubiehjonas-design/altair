import { describe, expect, it } from "vitest";
import { produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";
import { normaliser } from "@/lib/ialtair/texte";

const suite = (avant: string, q: string) => suiteDuRegistre(normaliser(q), normaliser(avant));

describe("IA.LTAIR : la suite d'une question sur un registre HACCP (tour 137)", () => {
  it.each([
    ["Quelles réceptions hier ?", "et jeudi ?", "quelles receptions recues jeudi"],
    ["Quelles réceptions hier ?", "et du 21 au 24 décembre ?", "quelles receptions recues du 21 au 24 decembre"],
    ["Quelles réceptions hier ?", "lesquelles étaient non conformes ?", "quelles livraisons ont ete refusees"],
    ["Le nettoyage est-il fait ?", "et hier ?", "qu est ce qu on a nettoye hier"],
    [
      "Combien d'étiquettes imprimées aujourd'hui ?",
      "et la semaine dernière ?",
      "les etiquettes faites la semaine derniere",
    ],
    [
      "Quels refroidissements ont été ratés ?",
      "et le mois dernier ?",
      "quels refroidissements ont ete rates le mois dernier",
    ],
    ["Quels produits périment aujourd'hui ?", "et demain ?", "quels produits periment demain"],
    ["La checklist d'ouverture est faite ?", "et la fermeture ?", "la checklist de fermeture est faite"],
    ["Résultat de la dernière analyse labo", "et la prochaine ?", "quand est la prochaine analyse"],
    ["Quels écarts restent à traiter ?", "comment je les ferme ?", "comment traiter un ecart"],
    ["Quelles livraisons ont été refusées ?", "comment on fait ?", "comment controler une livraison"],
    ["C'est quand la DLC de la crème ?", "et le lot ?", "numero de lot de la creme"],
    ["C'est quand la DLC de la crème ?", "et le beurre ?", "c est quand la dlc de la beurre"],
    ["La crème a été ouverte quand ?", "elle est encore bonne ?", "c est quand la dlc de la creme"],
  ])("%s puis %s", (avant, q, attendu) => {
    expect(suite(avant, q)).toBe(attendu);
    // La question réécrite n'est jamais réécrite une deuxième fois.
    expect(suiteDuRegistre(attendu, normaliser(avant))).toBeNull();
  });
  it("une suite réécrite se lit encore comme un registre : on peut enchaîner", () => {
    for (const avant of ["Quelles réceptions hier ?", "Le nettoyage est-il fait ?", "Les relevés d'hier"])
      expect(registreDemande(suite(avant, "et la semaine dernière ?")!), avant).not.toBeNull();
    expect(produitEtiquete(suite("C'est quand la DLC de la crème ?", "et le lot ?")!)).toEqual({
      nom: "creme",
      quoi: "lot",
    });
  });
  it.each([
    ["Quel est mon CA hier ?", "et jeudi ?"],
    ["Quelles réceptions hier ?", "merci"],
    ["Quelles réceptions hier ?", "quel est mon CA jeudi ?"],
    ["C'est quand la DLC de la crème ?", "pourquoi ?"],
    ["Quels écarts restent à traiter ?", "et jeudi ?"],
  ])("laisse son chemin habituel : %s puis %s", (avant, q) => expect(suite(avant, q)).toBeNull());
});
