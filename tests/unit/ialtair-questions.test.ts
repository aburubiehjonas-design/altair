import { describe, expect, it } from "vitest";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { calculer, definir, regleDuTravail } from "@/lib/ialtair/savoir";

/** Ce qu'IA.LTAIR comprend d'une question : le premier sujet, « savoir » (définition, calcul, règle), « ordre » ou rien. */
function compris(question: string): string {
  const l = lireQuestion(question);
  if (calculer(l.texte) || definir(l.texte)) return "savoir";
  if (regleDuTravail(l.texte, l.devine ? 0 : l.intentions.length)) return "savoir";
  if (l.ordre) return "ordre";
  return l.intentions[0] ?? "rien";
}

/** Questions écrites comme les gens les tapent. Une phrase nouvelle mal comprise s'ajoute ici avec sa correction. */
const QUESTIONS: Record<string, readonly string[]> = {
  connexions: ["quand est-ce que les ventes ont été mises à jour"],
  pannes: ["la machine à café est réparée ?"],
  retards: ["qui est en retard ce matin"],
  ca: [
    "combien font mes deux restaurants",
    "combien le restaurant a rapporté en octobre",
    "combien d'argent est rentré cette semaine",
    "Combien avons-nous fait hier ?",
    "on a fait combien samedi soir ?",
    "C.A. de novembre",
    "chiffre d'affair de la semene derniere",
    "c'est quoi le chiffre d'hier",
    "montre moi les ventes de la semaine",
    "recettes du week-end",
    "combien on a encaissé lundi",
    "mon CA par rapport à l'année dernière",
    "ca de noel",
  ],
  couverts: [
    "c'est quoi le ticket moyen le soir",
    "combien d'additions hier soir",
    "dépense par client",
    "les gens dépensent combien en moyenne",
    "combien de monde dimanche dernier",
    "quel est mon ticket moyen",
    "j'ai vendu combien de couverts en octobre",
    "panier moyen de la semaine dernière",
    "nombre de clients hier",
  ],
  ventes_detail: [
    "c'est quand qu'on vend le plus",
    "le soir ça représente combien",
    "à quelle heure on a le plus de monde",
    "ventes midi et soir",
    "est-ce qu'on fait plus le midi ou le soir",
    "quel jour marche le mieux",
    "vente à emporter ce mois",
    "quel est le meilleur jour de la semaine",
  ],
  meilleures_ventes: [
    "quels cocktails se vendent bien",
    "classement des plats",
    "on vend combien de pizzas",
    "le dessert le plus vendu",
    "qu'est ce que les clients commandent le plus",
    "top 5 des ventes",
    "quel plat se vend le mieux",
    "les plats les moins vendus",
    "flop des ventes",
  ],
  personnel: [
    "les charges salariales sont trop hautes ?",
    "cout de mes serveurs",
    "mon équipe me coûte combien",
    "masse salariale du mois dernier",
    "combien je paye mes employés",
    "coût des salaires en novembre",
    "est ce que j'ai trop de personnel",
  ],
  matiere: [
    "est ce que je dépense trop en marchandise",
    "la bouffe me coûte combien",
    "food cost du mois",
    "coût des marchandises",
    "mon coût matière est il trop élevé",
  ],
  prime_cost: ["quel est mon prime cost"],
  marge: ["marge brute de novembre", "je veux connaitre ma marge"],
  resultat: [
    "je suis dans le rouge ?",
    "j'ai gagné combien en vrai",
    "est ce que je suis rentable",
    "combien j'ai gagné le mois dernier",
    "bénéfice de novembre",
  ],
  charges: ["est-ce que je dépense trop", "mes dépenses du mois", "où part mon argent", "quel est le loyer"],
  tresorerie: [
    "je peux payer les salaires ce mois ci ?",
    "aurai je assez de tréso fin du mois",
    "tresorrie",
    "solde en banque",
    "combien il me reste sur le compte",
    "est ce que je vais être à découvert",
  ],
  a_payer: [
    "quels fournisseurs je n'ai pas encore payés",
    "qu'est ce que je dois régler vendredi",
    "à qui je dois de l'argent",
    "quelles factures dois-je payer",
    "quelles factures sont en retard",
    "échéances de la semaine",
    "combien je dois aux fournisseurs",
  ],
  prevision_ca: [
    "prévois mes ventes de janvier",
    "quel chiffre espérer pour le nouvel an",
    "ça va donner quoi la semaine prochaine",
    "estime le chiffre de samedi",
    "quel CA prévu demain",
    "prévision de la semaine prochaine",
    "à combien dois je m'attendre samedi",
  ],
  objectif: ["objectif du mois", "est ce que je vais atteindre mon objectif"],
  seuil: [
    "à partir de combien je gagne de l'argent",
    "seuil de rentabilité",
    "combien faut-il que je fasse par jour pour être rentable",
  ],
  achats: [
    "montre-moi les factures de novembre",
    "combien j'ai payé au boucher",
    "dépenses fournisseurs d'octobre",
    "combien j'ai acheté de viande",
    "combien j'ai dépensé chez metro",
    "mes achats de la semaine",
    "mon plus gros fournisseur",
  ],
  hausses: ["tarifs qui ont bougé", "quels prix ont augmenté", "qu'est ce qui a augmenté", "le beurre a t il augmenté"],
  prix_produit: [
    "la viande coûte combien en ce moment",
    "chez qui j'achète la farine",
    "j'achète le beurre à combien",
    "combien me coûte la viande",
    "le saumon est à combien",
    "combien je paye le poulet",
    "quel est le prix du saumon",
    "combien coûte le beurre ?",
    "prix de la tomate",
  ],
  livraisons: [
    "j'ai reçu quoi aujourd'hui",
    "livraisons du jour",
    "quelles commandes sont en retard",
    "qu'est ce qui arrive demain comme livraison",
  ],
  avoirs: ["avoirs en attente"],
  stock: [
    "je suis à court de quoi",
    "je n'ai plus de beurre",
    "quels produits sont presque finis",
    "qu'est ce qui va manquer",
    "j'ai encore des tomates ?",
    "est ce qu'il reste du lait",
    "rupture de stock",
    "il manque quoi en stock",
    "qu'est ce que je dois commander",
    "valeur de mon stock",
  ],
  plats: [
    "la rentabilité de ma carte",
    "je devrais retirer quel plat",
    "combien me rapporte l'entrecôte",
    "quels plats rapportent le plus",
    "quels plats sont les plus rentables",
    "marge du burger",
  ],
  equipe_jour: [
    "Yanis est là demain ?",
    "j'ai combien de monde en salle demain",
    "qui est arrivé récemment",
    "horaires de camille",
    "qui fait la fermeture ce soir",
    "il y a qui ce soir",
    "qui travaille demain",
    "qui bosse ce soir",
    "qui est en cuisine demain",
    "planning de vendredi",
  ],
  absences: ["qui est absent", "qui est en vacances", "congés de Marie", "y a t il des malades"],
  planning_propose: [
    "il faut combien de personnes en salle vendredi",
    "propose un planning pour la semaine prochaine",
    "fais moi un planning",
    "combien de serveurs samedi",
  ],
  haccp: [
    "les frigos sont bons ?",
    "on a oublié un contrôle ?",
    "tâches hygiène en retard",
    "ou en est la chaine du froid",
    "relevés de température oubliés",
    "nettoyage fait hier",
  ],
  avis: ["quels sont mes avis google", "que disent les clients de nous", "ma note google"],
  documents: [
    "quelles pièces manquent dans les dossiers du personnel",
    "mon contrat de location finit quand",
    "Yanis est en CDI ?",
    "suis-je prêt pour un contrôle",
    "quels contrats expirent",
    "assurance à renouveler",
  ],
  a_faire: ["que dois-je faire aujourd'hui", "quoi de neuf", "qu'est ce qui est urgent"],
  anomalies: [
    "est ce que tout va bien dans mes chiffres",
    "qu'est ce que je dois surveiller",
    "y a-t-il des anomalies",
    "quelque chose qui cloche",
    "un problème dans mes comptes ?",
  ],
  rentabilite: [
    "que me conseilles tu pour gagner plus",
    "comment baisser mes charges",
    "comment améliorer ma marge",
    "comment gagner plus d'argent",
    "donne des conseils pour réduire mes coûts",
  ],
  compte_rendu: [
    "raconte moi ma semaine",
    "est ce que l'affaire tourne bien",
    "le resto a tourné comment hier",
    "comment s'est passée la semaine",
    "est ce que novembre était un bon mois",
    "compte rendu de la semaine",
    "bilan du mois dernier",
    "résume moi la semaine",
    "fais un point sur novembre",
  ],
  tva: ["combien de TVA je dois", "combien de tva j'ai collecté"],
  paiements: [
    "part des cartes bleues",
    "part de la carte bancaire",
    "tickets restaurant du mois",
    "combien en espèces hier",
    "paiements",
  ],
  capacites: ["que sais-tu faire"],
  politesse: ["bonjour", "merci"],
  savoir: [
    "c'est quoi un avoir",
    "un salarié peut travailler combien d'heures par jour",
    "350 ttc ça fait combien hors taxe",
    "combien de jours de repos obligatoires",
    "c'est quoi le prime cost",
    "que veut dire dlc",
    "combien d'heures sup",
    "repos entre deux services",
    "combien fait 120 ht en ttc",
    "15 % de 2400",
  ],
  ordre: ["supprime la facture 12", "envoie un mail au fournisseur", "paie la facture metro"],
  meteo: ["météo demain"],
  rien: [
    "qui est le président",
    "donne moi une recette de tarte",
    "écris moi un poème",
    "qui a gagné la coupe du monde",
    "raconte moi une blague",
    "blabla truc",
    "?",
    "quelle est la capitale de l'Italie",
  ],
};

describe("IA.LTAIR comprend les questions telles qu'elles sont tapées", () => {
  for (const [attendu, phrases] of Object.entries(QUESTIONS))
    it.each([...phrases])(`${attendu} : %s`, (q) => {
      expect(compris(q)).toBe(attendu);
    });

  it("plusieurs sujets dans une question", () => {
    expect(lireQuestion("donne moi le CA et la masse salariale").intentions).toEqual(["ca", "personnel"]);
  });
  it("une question de suite reprend le contexte", () => {
    expect(lireQuestion("et la semaine dernière ?")).toMatchObject({ suite: true, intentions: [] });
  });
  it("une demande de page n'est pas une question de chiffre", () => {
    expect(lireQuestion("où est la page des allergènes").ouComment).toBe(true);
    expect(lireQuestion("comment ajouter un salarié")).toMatchObject({ ouComment: true, ordre: null });
  });
  it("un texte très long ou hostile ne bloque pas", () => {
    const t = performance.now();
    lireQuestion(`${"a ".repeat(5000)}' OR 1=1; <script>`);
    lireQuestion("combien ".repeat(600));
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
