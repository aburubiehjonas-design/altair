import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const chef = (q: string) => searchHelp(q, gerant).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing ?? "";

describe("aide : un lieu qui fume est un incendie (tour 192)", () => {
  it.each([
    "il y a quelque chose qui fume derrière le bar",
    "ça a fumé dans la réserve",
    "la réserve fume",
    "la cave fume",
    "le vestiaire fume",
    "la réserve fume aidez moi",
    "un truc fume sous le comptoir",
    "le tableau électrique fume",
    "dans la réserve ça fume",
    "la hotte fume",
  ])("« %s » donne la consigne", (q) => expect(helpEmergency(q)).not.toBeNull());

  it.each([
    "dans la réserve, Karim fume",
    "Karim fume dans la réserve",
    "un client fume en terrasse",
    "peut on fumer en terrasse",
    "la salle fumeur",
    "le bar brûle de monde",
    "la sauce brûle au fond",
    "la porte coupe feu",
  ])("« %s » n'est pas une alerte", (q) => expect(helpEmergency(q)).toBeNull());
});

it.each([
  ["j'ai supprimé un shift par erreur", "« Annuler »"],
  ["mes salariés travaillent le 31 au soir je les paie plus", "jour férié"],
  ["mon fils de 15 ans peut il m'aider cet été", "inspection du travail"],
  ["mon restaurant ferme à 2 heures du matin", "passe minuit"],
  ["mon chef part en vacances qui le remplace sur altair", "propre accès"],
  ["je veux tout supprimer et recommencer", "N'effacez pas"],
])("gérant : « %s »", (q, dit) => expect(chef(q)).toContain(dit));

it.each([
  ["je veux pas travailler le jour de l'an", "le plus tôt possible"],
  ["il neige je peux pas venir", "Appelez le restaurant"],
  ["mon pointage est en attente", "sans réseau"],
  ["le frigo est à 9 degrés", "0 et 4 °C"],
  ["le frigo affiche 7 °C", "0 et 4 °C"],
  ["quelle température pour le poulet", "à cœur"],
  ["renouveler mon cdd", "deux fois au plus"],
  ["quelqu'un a volé la caisse", "17"],
])("équipe : « %s »", (q, dit) => expect(salarie(q)).toContain(dit));

it("aide : les nouvelles réponses ne prennent pas les questions voisines", () => {
  expect(chef("je travaille depuis 15 ans dans la restauration")).not.toContain("inspection");
  expect(chef("faire le planning du 31 au soir")).not.toContain("Aucune règle");
  expect(chef("mon voisin se plaint je ferme à 2h du matin")).not.toContain("passe minuit");
  expect(salarie("le frigo numéro 5 c'est lequel")).not.toContain("0 et 4");
  expect(salarie("le frigo est à 3 degrés")).not.toContain("0 et 4");
  expect(salarie("le client anglais est allergique")).not.toContain("Souriez");
  expect(salarie("on m'a volé de l'argent dans mon casier")).not.toContain("Ne courez pas");
});
