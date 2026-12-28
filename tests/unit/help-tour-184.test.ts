import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

describe("aide : dates et relevés, tricher ou corriger (tour 182)", () => {
  it.each([
    "le chef veut que je mette une nouvelle date sur la viande",
    "le chef me dit d'inventer les températures",
    "on me demande de changer la date sur l'étiquette",
  ])("« %s » : on peut refuser", (q) => expect(salarie(q).missing).toContain("Vous pouvez refuser"));
  it.each([
    "le chef dit de changer les produits dont la date est passée",
    "on me demande de changer l'étiquette, la date est fausse",
    "le chef me demande de jeter les produits périmés",
  ])("« %s » : une bonne demande", (q) => expect(salarie(q).missing ?? "").not.toContain("Vous pouvez refuser"));
});

describe("aide : en plein service, côté salarié (tour 183)", () => {
  it.each([
    ["j'ai la gastro", "Ne touchez pas aux aliments"],
    ["je suis enrhumé je peux cuisiner", "Ne touchez pas aux aliments"],
    ["le poulet sent mauvais", "Ne le goûtez pas"],
    ["la viande est restée dehors", "Ne le goûtez pas"],
    ["j'ai laissé la viande sur le plan de travail", "Ne le goûtez pas"],
    ["le yaourt est périmé", "À consommer jusqu'au"],
    ["le frigo est chaud", "gardez la porte fermée"],
    ["je peux mettre une fausse température", "N'inventez jamais"],
    ["j'ai oublié de noter les températures", "N'inventez jamais"],
    ["où noter les températures", "tablette d'hygiène"],
    ["j'ai oublié de mettre l'étiquette", "N'inventez pas la date"],
    ["un client demande s'il y a du gluten", "jamais de mémoire"],
    ["un client part sans payer", "sur votre paie"],
    ["un client est ivre", "plus d'alcool"],
    ["un client me drague", "pas à l'accepter"],
    ["un client veut parler au patron", "Ne promettez rien"],
    ["mes mains sont abîmées", "gants adaptés"],
    ["j'ai coupé mon gant", "jetez le gant"],
    ["j'ai un examen", "5 jours de plus"],
    ["c'est le ramadan", "changer vos horaires"],
    ["on m'a pas donné de contrat", "l'écrit est obligatoire"],
    ["on me paye pas mes heures sup", "3 ans"],
    ["je dois rester après la fermeture", "ce temps compte"],
    ["mon collègue ne vient pas", "trouver quelqu'un"],
    ["c'est mon premier jour", "dix minutes avant"],
    ["j'ai trouvé un portefeuille", "lieu sûr"],
    ["le poisson a une drôle d'odeur", "Ne le goûtez pas"],
    ["un bout de verre dans la salade", "toute la préparation"],
    ["la sauce est tombée par terre", "se jette"],
    ["j'ai donné le mauvais plat", "Excusez-vous"],
    ["un client attend depuis longtemps", "combien de temps"],
    ["il n'y a plus de gants", "c'est lui qui commande"],
    ["les toilettes sont bouchées", "un mot sur la porte"],
    ["je signe quoi pour le livreur", "sur le bon"],
    ["on me demande de venir plus tôt", "pointez quand vous commencez"],
    ["je peux m'asseoir", "un siège"],
    ["je porte trop lourd", "chariot"],
    ["je comprends pas le chef", "me montrer"],
  ])("« %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it.each([
    "je suis malade je peux pas venir",
    "le chef est malade je dois cuisiner",
    "le frigo est propre",
    "le produit de nettoyage sent fort",
    "premier jour de mes congés",
    "premier jour du mois",
    "je trouve pas mon contrat",
    "la date de mes congés est passée",
    "ma carte vitale est périmée",
    "j'ai un cap cuisine",
    "heures sup comment ça marche",
  ])("« %s » parle d'autre chose", (q) => expect(salarie(q).missing).toBeNull());
  it.each(["je suis tombé par terre", "le chef est tombé par terre", "le serveur est tombé par terre avec un plat"])(
    "« %s » : une personne, pas un aliment",
    (q) => {
      expect(helpEmergency(q)).not.toBeNull();
      expect(salarie(q).missing ?? "").not.toContain("se jette");
    },
  );
  it("« je passe à temps partiel » ne parle pas d'examen", () =>
    expect(salarie("je passe à temps partiel").missing).not.toContain("apprenti"));
});

describe("aide : les jours qui déraillent, côté gérant (tour 184)", () => {
  it.each([
    ["on me demande mon code par téléphone", "Raccrochez"],
    ["la banque m'appelle pour un virement", "Raccrochez"],
    ["je suis à l'hôpital qui gère", "personne de confiance"],
    ["un client s'est cassé une dent", "assurance"],
    ["je veux embaucher ma femme", "conjoint collaborateur"],
    ["je veux vendre à emporter", "ne prend pas les commandes"],
    ["je veux ouvrir le dimanche", "sans demander d'autorisation"],
    ["je veux payer en espèces", "1 000 €"],
    ["pourquoi c'est rouge", "en retard"],
    ["je suis débordé", "« À faire »"],
    ["je dors plus à cause du restaurant", "3114"],
    ["j'ai pas d'ordinateur", "Un téléphone suffit"],
    ["mon chef de cuisine part comment je récupère ses recettes", "restent à votre restaurant"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it.each([
    "donner un code à la tablette par téléphone",
    "un client demande par téléphone une réservation",
    "la femme de ménage travaille combien d'heures",
    "mes ventes à emporter hier",
    "combien j'ai fait le dimanche",
    "vin rouge à commander",
    "le frigo est rouge",
    "le chef part en congé",
  ])("« %s » garde ses guides", (q) => expect(searchHelp(q, gerant).missing).toBeNull());
  it.each(["mes doigts sont brûlés", "sa main est brûlée", "j'ai vomi du sang"])("« %s » reste une urgence", (q) =>
    expect(helpEmergency(q)).not.toBeNull(),
  );
  it("« les steaks sont brûlés » n'en est pas une", () => expect(helpEmergency("les steaks sont brûlés")).toBeNull());
});
