import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { degreAnnonce, temperatureConseillee } from "@/lib/ialtair/froid";
import { usageDemande } from "@/lib/ialtair/usages";

const clair = (q: string) => enClair(q, true) ?? q;
const froid = (q: string) => degreAnnonce(clair(q)) ?? temperatureConseillee(clair(q));

/** Tour 142 : des produits laissés dehors, tièdes ou abîmés, qui donnaient un prix, les ventes ou un départ de salarié. */
describe("questions de cuisine, tour 142", () => {
  it.each([
    ["le riz est a 30 depuis une demi heure", "Température d'un plat chaud"],
    ["le riz est a 30", "Température d'un plat chaud"],
    ["la sauce est a 50 depuis un quart d heure", "Température d'un plat chaud"],
    ["la sauce est a 50 depuis une heure et demie", "Température d'un plat chaud"],
    ["la viande est restee dehors", "Un plat hors du froid"],
    ["la viande est restee dans le camion", "Un plat hors du froid"],
    ["j ai sorti le beurre ce matin", "Un plat hors du froid"],
    ["buffet du brunch combien de temps", "Un plat hors du froid"],
    ["la viande hachee est a 6 a la livraison", "Température d'un produit"],
    ["le plat est tiede", "Température à respecter"],
  ])("%s", (question, titre) => {
    expect(froid(question)?.titre).toBe(titre);
  });

  it("après trois heures tiède, on jette ; une viande livrée à 6 °C est refusée", () => {
    expect(froid("la soupe est a 45 depuis 3 heures")?.texte).toContain("jetez les plats");
    expect(froid("la sauce est a 50 depuis un quart d heure")?.texte).not.toContain("jetez les plats");
    expect(froid("la viande hachee est a 6 a la livraison")?.texte).toContain("Refusez le produit");
  });

  it("une moisissure ne s'enlève pas au couteau", () => {
    expect(usageDemande(clair("la confiture est moisie on enleve le dessus"))?.titre).toBe("Un produit douteux");
  });

  it("une personne restée dehors n'est pas un plat", () => {
    for (const q of ["le client est reste dehors", "un employe est reste dehors", "la terrasse est restee dehors"]) {
      expect(froid(q)?.titre).not.toBe("Un plat hors du froid");
    }
  });

  it.each([
    ["on peut remplir les releves d hier", "comment rattraper un releve oublie"],
    ["antidater un releve", "comment rattraper un releve oublie"],
    ["saisir un releve en retard", "comment rattraper un releve oublie"],
    ["la sonde est tombee par terre", "comment verifier qu un thermometre est juste"],
    ["quand on a nettoye la machine a glace", "quand a ete nettoyee la machine a glace"],
    ["qu est ce qu il reste a faire en haccp", "que reste t il a faire en haccp"],
    ["il reste quoi a faire en haccp", "que reste t il a faire en haccp"],
    ["est ce que tout va bien en cuisine", "le haccp est a jour"],
    ["combien de fois le frigo a depasse ce mois", "quel frigo a eu le plus de releves hors limites ce mois"],
    ["la temperature moyenne du frigo cuisine", "la moyenne des temperatures du frigo cuisine ce mois ci"],
    ["rappel de produit en cours", "les produits rappeles"],
    ["refroidissement trop long", "le plat n est pas descendu sous 10 en 2 h"],
    ["le refroidissement de la sauce a pris 3 heures", "le plat n est pas descendu sous 10 en 2 h"],
    ["les cartons en chambre froide", "comment ranger la chambre froide"],
    ["la viande crue au dessus des desserts", "comment ranger la chambre froide"],
    ["la viande est au dessus des desserts", "comment ranger la chambre froide"],
    ["la planche est abimee", "changer les planches a decouper"],
    ["la livraison est arrivee sans etiquette", "un produit livre sans etiquette"],
    ["quel lot de creme on utilise", "le lot de la creme"],
  ])("%s, en clair", (question, attendu) => {
    expect(clair(question)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });

  it.each([
    ["l etiquette ne s imprime pas", "L'étiquette ne s'imprime pas"],
    ["imprimante etiquettes en panne", "L'étiquette ne s'imprime pas"],
    ["la vaisselle est encore mouillee", "Une vaisselle encore mouillée"],
    ["refroidir sans cellule", "Refroidir sans cellule"],
    ["la cellule de refroidissement ne marche plus", "Refroidir sans cellule"],
    ["combien coute une analyse", "Le prix d'une analyse"],
  ])("%s", (question, titre) => {
    expect(usageDemande(question)?.titre).toBe(titre);
  });

  it.each(["un verre de vin pas sec", "combien coute mon labo"])(
    "« %s » n'est pas une question d'hygiène",
    (question) => {
      expect(usageDemande(question)?.titre ?? "").not.toMatch(/vaisselle|analyse/);
    },
  );
});
