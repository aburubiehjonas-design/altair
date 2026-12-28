import { describe, expect, it } from "vitest";
import { constatDit } from "@/lib/ialtair/constats";
import { temperatureConseillee } from "@/lib/ialtair/froid";
import { registreDemande } from "@/lib/ialtair/registres";
import { nommeDansRegistre } from "@/lib/ialtair/registres-nommes";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";

/** Des incidents dits comme en cuisine, qui donnaient un chiffre sans rapport (tour 123, C01-484 à C01-491). */
describe("incidents de cuisine", () => {
  it.each([
    ["J'ai oublié de refroidir la soupe hier soir", "Un plat resté trop longtemps tiède"],
    ["J'ai oublié de mettre la viande au frigo hier soir", "Un plat resté trop longtemps tiède"],
    ["Il manque l'étiquette sur un bac", "Un produit sans étiquette"],
    ["Le vide est percé sur le sous-vide", "Un emballage percé"],
    ["Le sous-vide est gonflé", "Une conserve ou un emballage gonflé"],
    ["Je me suis trompé de température", "Corriger un relevé faux"],
    ["J'ai noté 40 au lieu de 4", "Corriger un relevé faux"],
    ["Le relevé est faux", "Corriger un relevé faux"],
    ["Le poisson est arrivé sans glace", "Du poisson livré sans glace"],
    ["Je peux resservir le pain des tables ?", "Resservir ce qui revient d'une table"],
    ["Je n'ai plus de sonde", "Un thermomètre hors d'usage"],
  ])("%s", (q, titre) => expect(constatDit(normaliser(q))?.titre).toBe(titre));

  it.each([
    "Combien de poissons livrés ce mois-ci ?",
    "J'ai commandé 40 kilos au lieu de 4",
    "Je me suis trompé dans l'inventaire",
    "Qui a noté la température ce matin ?",
  ])("ne prend pas une autre question : %s", (q) =>
    expect(["Corriger un relevé faux", "Du poisson livré sans glace"]).not.toContain(constatDit(normaliser(q))?.titre),
  );

  it("du verre trouvé par un client n'est pas un nombre de couverts", () => {
    expect(usageDemande(normaliser("Un client a trouvé un bout de verre"))?.titre).toBe(
      "Un client a trouvé quelque chose dans son plat",
    );
  });

  it("un refroidissement raté, dit avec ou sans degrés", () => {
    for (const q of [
      "La sauce n'est pas descendue sous 10 en 2 heures",
      "La soupe n'est pas descendue en dessous de 10 °C en deux heures",
    ])
      expect(temperatureConseillee(normaliser(q))?.texte, q).toMatch(/raté.*Jetez-le/);
    expect(temperatureConseillee(normaliser("La sauce est descendue à 10 en 3 heures"))?.texte).toMatch(/^Non/);
    expect(temperatureConseillee(normaliser("La sauce est descendue à 9 en 1 heure"))?.texte).toMatch(/^Oui/);
  });

  it("le lavage des mains n'est pas une fréquence de ménage (C01-496)", () => {
    expect(usageDemande(normaliser("Combien de fois laver les mains par jour ?"))?.titre).toBe("Le lavage des mains");
  });

  it("le produit et la fréquence d'un poste du plan de nettoyage (C01-494)", () => {
    for (const [q, nom] of [
      ["Avec quel produit nettoyer la hotte ?", "hotte"],
      ["Quel produit pour nettoyer le sol ?", "sol"],
      ["Avec quoi je nettoie le plan de travail ?", "plan de travail"],
      ["Quand est-ce qu'il faut nettoyer la chambre froide ?", "chambre froide"],
    ] as const)
      expect(nommeDansRegistre(normaliser(q)), q).toEqual({ quoi: "methode", nom });
    // Les mains et les plaies ne sont pas des postes du plan (CA01-12).
    for (const q of ["Quand laver les mains ?", "Quel produit pour nettoyer une plaie ?"])
      expect(nommeDansRegistre(normaliser(q)), q).toBeNull();
    expect(nommeDansRegistre(normaliser("Quand nettoyer le lave-mains ?"))).toEqual({
      quoi: "methode",
      nom: "lave mains",
    });
    // Le ramonage obligatoire de la hotte garde sa réponse.
    expect(nommeDansRegistre(normaliser("Tous les combien on nettoie la hotte ?"))).toBeNull();
  });

  it("trois retours du contre-audit (C01-492)", () => {
    expect(temperatureConseillee(normaliser("Le prix est descendu à 12 en 2 heures"))).toBeNull();
    expect(registreDemande(normaliser("Étiquettes à identifier"))).toBe("a_identifier");
    expect(registreDemande(normaliser("On a oublié des nettoyages ce mois-ci"))).toBe("oublis");
    expect(nommeDansRegistre(normaliser("Dernier refroidissement bon ?"))).toEqual({ quoi: "refroidi", nom: "" });
  });

  it("la durée d'une panne de froid", () => {
    for (const q of [
      "Combien de temps le frigo est resté trop chaud ?",
      "Depuis quand la vitrine est trop chaude ?",
      "La panne de froid a duré combien de temps ?",
      "Combien de temps la chambre froide est restée hors plage hier ?",
      "Le frigo est revenu à la bonne température ?",
    ])
      expect(registreDemande(normaliser(q)), q).toBe("durees");
    expect(registreDemande(normaliser("Combien de temps la viande est restée au frigo ?"))).not.toBe("durees");
  });
});
