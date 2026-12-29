import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { appareilDecrit, degreAnnonce, temperatureConseillee } from "@/lib/ialtair/froid";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";
import { usageDemande } from "@/lib/ialtair/usages";

/** Tour 139 : des questions de cuisine qui donnaient la trésorerie, les ventes, ou une consigne fausse. */
describe("questions de cuisine, tour 139", () => {
  it("une vitrine chaude tient les plats à 63 °C au moins, une vitrine trop chaude reste froide", () => {
    const lire = (q: string) => (degreAnnonce(q) ?? temperatureConseillee(q))?.texte ?? "";
    expect(lire("la vitrine chaude est a 55")).toContain("63 °C");
    expect(lire("la vitrine chaude est a 55")).toContain("pas assez chaud");
    expect(lire("la vitrine chaude est a 55")).not.toContain("autre appareil");
    for (const q of ["ma vitrine chaude est a 45 depuis 3 heures", "la soupe est a 45 depuis 3 heures"]) {
      expect(lire(q)).toContain("jetez les plats");
      expect(lire(q)).not.toContain("emontez-le vite");
    }
    expect(lire("ma vitrine chaude est a 45 depuis une heure")).toContain("Réchauffez vite");
    expect(appareilDecrit("la vitrine chaude ne chauffe plus")?.titre).toBe(
      "Un appareil de maintien au chaud à vérifier",
    );
    expect(lire("la vitrine chaude est a 70")).toContain("dans la limite");
    expect(lire("la vitrine est trop chaude 8 degres")).toContain("Vitrine réfrigérée");
  });

  it.each([
    ["le poisson vient d ou", "les receptions de poisson"],
    ["le poisson de ce matin est trace", "les receptions de poisson ce matin"],
    ["combien de releves on a fait hier", "les releves hier"],
    ["les temperatures les plus hautes ce mois ci", "la temperature la plus haute ce mois ci"],
    ["ou est le plan de nettoyage", "quels nettoyages restent a faire"],
    ["c est a qui de nettoyer la plonge", "le nettoyage de la plonge est fait"],
    ["on peut faire le haccp sans internet", "comment faire un releve sans reseau"],
    ["un client avec un chien", "on peut refuser un chien"],
    ["temps de contact du desinfectant", "comment utiliser un desinfectant"],
    ["est ce que je peux valider le pms", "comment valider le pms"],
    ["on a eu un controle ce matin", "que faire apres un controle d hygiene"],
    ["la date de la vinaigrette est effacee", "la date de l etiquette est effacee"],
    ["j ai du saumon rappele", "que faire d un lot rappele"],
    ["verifie les rappels", "les produits rappeles"],
    ["on a eu quelle note au controle", "quel est notre niveau alim confiance"],
    ["qu est ce que je dis au controleur", "le controleur arrive je fais quoi"],
    ["resume la semaine en hygiene", "le bilan haccp de cette semaine"],
    ["dernier etalonnage du thermometre", "quels thermometres sont a verifier"],
  ])("%s", (question, attendu) => {
    expect(enClair(question, true)).toBe(attendu);
  });

  it.each([
    ["je peux garder ma montre", "Montre, alliance et vernis en cuisine"],
    ["on change les torchons quand", "Torchons, éponges et chiffons"],
    ["le sac poubelle fuit", "Un sac poubelle percé"],
    ["le livreur est arrive avec un camion pas froid", "Un camion de livraison sale ou pas froid"],
    ["le personnel peut manger en cuisine", "Manger dans la cuisine"],
    ["un carton d oeufs est tombe", "Un œuf cassé ou fêlé"],
    ["comment nettoyer la machine a glace italienne", "Nettoyer une machine à glace ou à chantilly"],
  ])("%s", (question, titre) => {
    expect(usageDemande(question)?.titre).toBe(titre);
  });

  it("le verbe « montrer » n'est pas la montre du cuisinier", () => {
    for (const q of [
      "l ecran montre la cuisine",
      "montre en detail le planning de la cuisine",
      "montre au jour le jour les ventes cuisine",
    ])
      expect(usageDemande(q)?.titre).not.toBe("Montre, alliance et vernis en cuisine");
    expect(usageDemande("on peut porter une montre en cuisine")?.titre).toBe("Montre, alliance et vernis en cuisine");
  });

  it("une personne rappelée n'est pas un produit rappelé", () => {
    expect(enClair("j ai un client rappele", true)).toBeNull();
    expect(enClair("j ai un employe rappele", true)).toBeNull();
  });

  it("le temps de pause reste celui de l'équipe", () => {
    expect(enClair("temps de pause", true)).toBeNull();
  });

  it("la suite garde le registre d'avant", () => {
    expect(suiteDuRegistre("et la plus haute", "quelle temperature ce matin")).toBe(
      "la temperature la plus haute ce matin",
    );
    expect(suiteDuRegistre("qui les a fermes", "les ecarts du mois")).toBe("les ecarts clos");
    expect(suiteDuRegistre("c etait quoi le probleme", "la derniere analyse du labo")).toBe(
      "que faire apres un resultat non conforme",
    );
    expect(suiteDuRegistre("elles marchent", "quels thermometres sont a verifier")).toBe(
      "quels thermometres sont a verifier",
    );
  });
});
