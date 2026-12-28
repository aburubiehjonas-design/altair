import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

describe("aide : questions courtes du gérant (tour 188)", () => {
  it.each([
    ["la caisse ne tombe pas juste", "Recomptez à deux"],
    ["il manque 20 euros dans la caisse", "Recomptez à deux"],
    ["la tablette de la cuisine reste blanche", "rouvrez-la"],
    ["comment on revient en arrière", "annuler un relevé"],
    ["changement d'heure d'hiver sur le planning", "rien à régler"],
    ["les jours fériés comptent dans les congés", "n'est pas retiré"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));

  it.each([
    ["mon salarié veut une attestation pour son logement", "faire-une-attestation-pour-un-salarie"],
    ["comment récupérer la tva", "prevoir-la-tva"],
    ["je veux fermer deux semaines en août", "indiquer-les-jours-fermes"],
    ["le lien ouvre un autre restaurant", "changer-de-restaurant-affiche"],
    ["ma fiche google a changé de compte", "relier-google-et-les-reseaux"],
    ["je veux augmenter tout le monde de 3 pour cent", "faire-un-avenant"],
    ["je veux être prévenu quand un avis arrive", "choisir-ses-notifications"],
  ])("« %s » → %s", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));

  it.each(["la caisse est juste à côté", "erreur sur la commande passée à la caisse", "changer les horaires d'hiver"])(
    "« %s » garde ses guides",
    (q) => expect(searchHelp(q, gerant).missing).toBeNull(),
  );
});

describe("aide : questions courtes du salarié (tour 188)", () => {
  it.each([
    ["j'ai plus de batterie pour pointer", "borne du restaurant"],
    ["j'ai pointé deux fois", "l'heure exacte"],
    ["j'ai badgé à la place d'un collègue", "corriger les deux"],
    ["on me demande de pointer pour un collègue", "Chacun pointe pour soi"],
    ["j'ai pas de smartphone", "sur un ordinateur"],
    ["je me suis trompé de code", "dernier message"],
    ["j'ai mauvais code de porte", "ni les portes"],
    ["mon bulletin est faux", "3 ans"],
    ["mon collègue m'a pris mon jour", "change le planning"],
    ["je peux manger gratuitement", "fiche de paie"],
    ["mon chef veut que je vienne demain alors que je suis de repos", "pas obligé"],
    ["la chambre froide sonne", "porte est bien fermée"],
    ["j'ai fini l'huile", "ce qui manque"],
    ["le plat est tombé", "se jette"],
    ["quelle date je mets sur la sauce", "ne devinez jamais"],
    ["comment laver le trancheur", "Débranchez"],
    ["je veux changer de poste", "avenant"],
    ["je peux partir plus tôt", "attendez son accord"],
  ])("« %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));

  it.each(["j'ai fini mon service", "quelle date pour mes vacances", "combien je travaille"])(
    "« %s » parle d'autre chose",
    (q) => expect(salarie(q).missing).toBeNull(),
  );
});

describe("aide : gestes sans guide (tour 189)", () => {
  it.each([
    ["importer un document dans le dossier d'un salarié", "ranger-un-papier-de-salarie"],
    ["où mettre la carte d'identité de mon salarié", "ranger-un-papier-de-salarie"],
    ["ajouter un compte bancaire", "ajouter-un-compte-bancaire"],
    ["valider la comptabilité d'une facture", "valider-la-comptabilite-dune-facture"],
    ["changer l'adresse de la carte des allergènes", "changer-ou-couper-le-qr-des-allergenes"],
    ["modifier un qcm", "former-la-salle-a-vendre"],
    ["retrouver le contrat signé d'un salarié", "retrouver-un-document-dun-salarie"],
    ["supprimer un compte bancaire", "supprimer-un-compte-bancaire"],
    ["poser le qr des allergènes", "poser-le-qr-des-allergenes"],
  ])("« %s » → %s", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));
});
