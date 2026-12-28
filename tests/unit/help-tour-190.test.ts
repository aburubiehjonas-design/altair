import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

describe("aide : fumer n'est pas un incendie (tour 190)", () => {
  it.each([
    "mon collègue fume dans la cuisine",
    "un cuisinier fume dans la réserve",
    "le chef fume pendant le service",
  ])("« %s » : pas d'alerte, la règle", (q) => {
    expect(helpEmergency(q)).toBeNull();
    expect(salarie(q).missing).toContain("interdit de fumer");
  });
  it.each([
    "le four fume dans la cuisine",
    "la friteuse fume",
    "mon collègue crie, la friteuse fume",
    "mon collègue fume, il brûle",
    "il y a de la fumée dans la cuisine",
    "le ticket ne sort pas et l'imprimante fume",
    "imprimante de cuisine qui fume",
    "l'imprimante fait des étincelles",
    "ma tablette fume",
    "la télé fume",
    "la chambre froide fume",
    "l'ordinateur brûle",
    "l'imprimante se met à fumer",
    "la prise a fumé",
    "le chargeur chauffe et fume",
    "les plaques fument",
    "tout fume",
    "l'ordinateur fume",
    "le poêle fume dans la salle",
    "mon collègue a jeté sa cigarette, la poubelle fume",
    "le chef fume, l'huile fume",
    "ça fume",
  ])("« %s » : l'alerte reste", (q) => expect(helpEmergency(q)).not.toBeNull());
});

it.each([
  "le saumon fume",
  "combien coûte un carton de saumon fumé",
  "j'ai reçu un carton de magret fumé abîmé",
  "température de la vitrine pour le saumon fumé",
  "le trancheur pour le jambon fumé est sale",
  "la plaque de lard fumé est périmée",
  "quelle huile avec le saumon fumé",
  "la réserve de poisson fumé",
  "poêle de lardons fumés",
  "thé fumé en carton",
  "carton de truite fumée ouvert",
  "dans la réserve, interdit de fumer",
  "vestiaire interdit de fumer",
  "à la cave interdiction de fumer",
  "dans la réserve Karim fume",
  "mon commis au vestiaire fume",
  "à quelle température l'huile fume",
  "la soupe fume",
  "le chef fume devant la réserve",
  "à la caisse un client fume",
  "le barbecue fume",
  "où ranger le saumon fumé",
  "la tablette est lente",
])("aide : « %s » n'est pas une alerte", (q) => expect(helpEmergency(q)).toBeNull());

it("aide : une imprimante qui fume ne se rallume pas", () =>
  expect(salarie("le ticket ne sort pas et l'imprimante fume").missing ?? "").not.toContain("rallumez"));

describe("aide : questions du quotidien (tour 190)", () => {
  it.each([
    ["mon collègue ne se lave pas les mains", "sans l'accuser"],
    ["faut il laver les gants", "on les jette"],
    ["faut il mettre une charlotte", "attachés et couverts"],
    ["faut il goûter les plats", "cuillère propre"],
    ["le client dit que c'est trop salé", "reprenez l'assiette"],
    ["le client veut me parler", "Écoutez-le"],
    ["je dois ouvrir et j'ai pas les clés", "message écrit"],
    ["je fais la fermeture", "gaz et plaques"],
    ["puis-je travailler ailleurs", "48 heures"],
    ["puis-je voir les heures des autres", "à vous"],
    ["combien de jours de vacances par an", "2,5 jours"],
    ["puis-je prendre une photo de la cuisine", "sans son accord"],
    ["j'ai trouvé une souris", "responsable"],
    ["je suis nouveau", "dix minutes avant"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));

  it.each([
    ["altair peut faire la compta", "Pennylane"],
    ["altair garde mes données où", "en France"],
    ["un serveur fume dans la réserve", "interdit"],
  ])("gérant : « %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));

  it.each([
    ["qui me prévient si le frigo tombe", "choisir-ses-notifications"],
    ["changement d'heure de livraison", "changer-le-jour-dune-livraison"],
    ["où voir mes avis", "repondre-a-un-avis"],
    ["je suis perdu avec les taxes", "prevoir-la-tva"],
    ["combien de temps on garde une sauce", "imprimer-une-etiquette-dlc"],
  ])("gérant : « %s » → %s", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));

  it.each(["le frigo est rangé", "la salade est lavée", "où est mon planning", "je veux poser un congé"])(
    "« %s » : pas de réponse à côté",
    (q) => expect(salarie(q).missing).toBeNull(),
  );
});

describe("aide : les imprévus (tour 191)", () => {
  it.each([
    ["un salarié est parti en plein service", "Une sanction se prépare au calme"],
    ["un salarié n'a pas de compte en banque", "1 500 €"],
    ["le facteur a apporté un recommandé", "date de réception"],
    ["la mairie me demande un papier", "par écrit"],
    ["une association demande un don", "Rien ne vous oblige"],
    ["le fournisseur refuse de reprendre", "avoir"],
    ["la facture est au mauvais nom", "corrigée"],
    ["mon ordinateur est cassé", "Rien n'est perdu"],
  ])("gérant : « %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));

  it.each([
    ["je pleure au travail", "3114"],
    ["je me suis disputé avec un collègue", "au calme"],
    ["on me donne toujours les pires horaires", "un samedi sur quatre"],
    ["je suis toujours tout seul en cuisine", "charge lourde"],
    ["je suis trop fatigué", "la fatigue blesse"],
    ["je veux arrêter mon apprentissage", "médiateur"],
    ["on m'a renvoyé chez moi", "Notez l'heure"],
    ["le couteau ne coupe plus", "il glisse"],
    ["la commande est illisible", "Ne devinez pas"],
    ["le ticket ne sort pas", "rouleau"],
    ["un client veut payer en liquide", "1 000 €"],
    ["un client a oublié sa veste", "décrire"],
    ["un client veut réserver", "le nombre de personnes"],
    ["combien de personnes ce soir", "au début du service"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));

  it.each(["je mange tout seul", "on m'a dit de rentrer la livraison", "je pleure en coupant les oignons"])(
    "« %s » : pas de réponse à côté",
    (q) => expect(salarie(q).missing).toBeNull(),
  );
});
