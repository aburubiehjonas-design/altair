/**
 * Tarifs publics des logiciels du marché, relevés pour le comparateur du site public (v0.310).
 *
 * RÈGLES (demande du porteur, 10/12/2026) :
 * - aucun prix inventé : chaque montant vient d'une page publique (`source`), relevée à la date `checked` ;
 * - un éditeur qui ne publie pas de prix est écrit « sur devis » (`cents: null`) et n'entre dans AUCUN calcul ;
 * - les montants sont des entiers en centimes (aucun flottant dans un calcul d'argent, cf. CLAUDE.md) ;
 * - ALTAIR ne « remplace » jamais un logiciel entier : la colonne `covered` dit ce qu'ALTAIR couvre aujourd'hui.
 * Avant de modifier un prix : relire la page source et changer `checked`.
 */
export const PRICES_CHECKED = "2026-12-10";
export const PRICES_CHECKED_LABEL = "10 décembre 2026";

/** Base de facturation publiée par l'éditeur. */
export type PriceUnit = "site" | "employee" | "account" | "seat";
export const UNIT_LABEL: Record<PriceUnit, string> = {
  site: "par établissement",
  employee: "par salarié",
  account: "par compte",
  seat: "par licence",
};

export interface PriceRef {
  id: string;
  vendor: string;
  offer: string;
  /** Prix mensuel en centimes, ou `null` = sur devis (jamais compté). */
  cents: number | null;
  unit: PriceUnit;
  /** HT, TTC ou non précisé par la source. */
  tax: "HT" | "non précisé";
  conditions: string;
  source: string;
  /** Vrai si le relevé vient d'un comparateur tiers et non de la page de l'éditeur. */
  secondary?: boolean;
}

export type CategoryId = "planning" | "pointeuse" | "haccp" | "achats" | "avis";

export interface Category {
  id: CategoryId;
  label: string;
  /** Module ALTAIR en service qui couvre ce besoin. */
  altair: string;
  moduleSlug: "haccp" | "rh-planning" | "achats" | "marketing";
  /** Ce qu'ALTAIR couvre aujourd'hui, dit sans détour. */
  covered: string;
  /** Ce qu'ALTAIR ne fait pas (encore) face à ces logiciels. */
  notCovered: string;
  refs: PriceRef[];
}

const SKELLO = "https://www.skello.io/pricing";
const COMBO = "https://www.leptidigital.fr/logiciels/combo/";
const HACCP_CMP = "https://hackceleration.com/fr/labs/meilleur/logiciel-haccp";
const STOCK_CMP = "https://hackceleration.com/fr/labs/meilleur/logiciel-gestion-restaurant";

export const CATEGORIES: Category[] = [
  {
    id: "planning",
    label: "Planning et suivi RH",
    altair: "RH & Planning",
    moduleSlug: "rh-planning",
    covered:
      "Planning à la semaine, absences, modèles, publication et signature du planning, congés, contrats, registre du personnel, export mensuel pour le comptable.",
    notCovered: "ALTAIR ne fait pas la paie : il prépare l'export pour votre comptable.",
    refs: [
      {
        id: "combo-time",
        vendor: "Combo",
        offer: "Time",
        cents: 6800,
        unit: "site",
        tax: "HT",
        conditions: "Par établissement, prix variable selon le nombre de salariés actifs ; pointeuse en option.",
        source: COMBO,
        secondary: true,
      },
      {
        id: "skello-planning",
        vendor: "Skello",
        offer: "Planning Standard",
        cents: 7900,
        unit: "site",
        tax: "non précisé",
        conditions: "Prix « dès », −10 % avec engagement annuel.",
        source: SKELLO,
      },
      {
        id: "combo-people",
        vendor: "Combo",
        offer: "People",
        cents: 8900,
        unit: "site",
        tax: "HT",
        conditions: "Par établissement, avec signature électronique et gestion avancée des congés.",
        source: COMBO,
        secondary: true,
      },
      {
        id: "skello-planning-max",
        vendor: "Skello",
        offer: "Planning Max",
        cents: 10900,
        unit: "site",
        tax: "non précisé",
        conditions: "Prix « dès », −10 % avec engagement annuel.",
        source: SKELLO,
      },
    ],
  },
  {
    id: "pointeuse",
    label: "Pointeuse et émargement",
    altair: "Pointeuse",
    moduleSlug: "rh-planning",
    covered: "Pointage sur tablette avec photo et signature, feuille d'émargement, écarts entre le prévu et le réel.",
    notCovered: "Pas de badge physique : le pointage se fait sur la tablette de l'établissement.",
    refs: [
      {
        id: "combo-pointeuse",
        vendor: "Combo",
        offer: "Option pointeuse",
        cents: 200,
        unit: "employee",
        tax: "HT",
        conditions: "Par salarié, en plus d'une offre Time ou People.",
        source: COMBO,
        secondary: true,
      },
      {
        id: "skello-badgeuse",
        vendor: "Skello",
        offer: "Badgeuse Standard",
        cents: 5900,
        unit: "site",
        tax: "non précisé",
        conditions: "Prix « dès », −10 % avec engagement annuel.",
        source: SKELLO,
      },
    ],
  },
  {
    id: "haccp",
    label: "HACCP et hygiène",
    altair: "HACCP",
    moduleSlug: "haccp",
    covered:
      "Relevés de température, contrôle à réception, plan de nettoyage, traçabilité, étiquettes, huiles, listes de contrôle, historique et accès pour le contrôleur.",
    notCovered: "Les sondes de température connectées ne sont pas encore en service.",
    refs: [
      {
        id: "traqfood-starter",
        vendor: "Traqfood",
        offer: "Starter",
        cents: 1999,
        unit: "site",
        tax: "HT",
        conditions: "Facturation annuelle, 2 utilisateurs, un seul point de vente (24,99 € au mois).",
        source: "https://traqfood.com/",
      },
      {
        id: "traqfood-manager",
        vendor: "Traqfood",
        offer: "Manager",
        cents: 3999,
        unit: "site",
        tax: "HT",
        conditions: "Facturation annuelle, utilisateurs illimités (44,99 € au mois).",
        source: "https://traqfood.com/",
      },
      {
        id: "backresto",
        vendor: "BackResto",
        offer: "Abonnement",
        cents: 1490,
        unit: "site",
        tax: "HT",
        conditions:
          "Avec engagement d'un an (19,90 € HT sans engagement), utilisateurs illimités ; sondes et imprimante en option. Relevé le 12 décembre 2026.",
        source: "https://www.digital-restaurateur.fr/solutions/backresto",
        secondary: true,
      },
      {
        id: "octopus",
        vendor: "Octopus HACCP",
        offer: "Abonnement",
        cents: 5500,
        unit: "site",
        tax: "non précisé",
        conditions: "Prix « à partir de », 5 modules minimum ; tablette, capteurs et imprimante en plus.",
        source: HACCP_CMP,
        secondary: true,
      },
      {
        id: "epackpro",
        vendor: "ePackPro",
        offer: "Toutes offres",
        cents: null,
        unit: "site",
        tax: "non précisé",
        conditions: "Aucun prix publié par l'éditeur.",
        source: HACCP_CMP,
        secondary: true,
      },
    ],
  },
  {
    id: "achats",
    label: "Commandes, stocks et fiches techniques",
    altair: "Achats",
    moduleSlug: "achats",
    covered:
      "Commandes fournisseurs avec bon de commande par e-mail, réceptions, demandes d'avoir, inventaires chiffrés, fiches techniques et coût matière.",
    notCovered: "Pas encore de lien avec la caisse : le stock théorique ne se déduit pas des ventes.",
    refs: [
      {
        id: "melba",
        vendor: "Melba",
        offer: "Socle",
        cents: 4900,
        unit: "site",
        tax: "HT",
        conditions: "Par site ; chaque module supplémentaire coûte 49 € ou 99 €.",
        source: STOCK_CMP,
        secondary: true,
      },
      {
        id: "koust",
        vendor: "Koust",
        offer: "Essentiel",
        cents: 8000,
        unit: "site",
        tax: "non précisé",
        conditions: "Par site, facturation annuelle (90 € au mois).",
        source: STOCK_CMP,
        secondary: true,
      },
      {
        id: "yokitup",
        vendor: "Yokitup",
        offer: "Offre complète",
        cents: 15900,
        unit: "site",
        tax: "non précisé",
        conditions: "Par site ; une offre Lite gratuite existe.",
        source: STOCK_CMP,
        secondary: true,
      },
      {
        id: "inpulse",
        vendor: "Inpulse",
        offer: "Toutes offres",
        cents: null,
        unit: "site",
        tax: "non précisé",
        conditions: "Aucun prix publié par l'éditeur.",
        source: STOCK_CMP,
        secondary: true,
      },
      {
        id: "apicbase",
        vendor: "Apicbase",
        offer: "Toutes offres",
        cents: null,
        unit: "site",
        tax: "non précisé",
        conditions: "Aucun prix publié par l'éditeur.",
        source: STOCK_CMP,
        secondary: true,
      },
    ],
  },
  {
    id: "avis",
    label: "Avis Google et fiche d'établissement",
    altair: "Marketing · Google",
    moduleSlug: "marketing",
    covered:
      "Avis réunis au même endroit, réponses préparées, règles de réponse, fiche Google, actualités et liste des sites de référencement.",
    notCovered:
      "La publication directe sur Google demande de relier votre compte Google ; pas de diffusion automatique sur des dizaines d'annuaires.",
    refs: [
      {
        id: "guest-suite",
        vendor: "Guest Suite",
        offer: "Pack Étoiles",
        cents: 3900,
        unit: "site",
        tax: "non précisé",
        conditions: "Prix « à partir de » pour un indépendant, un établissement.",
        source: "https://www.lafabriquedunet.fr/logiciels/comparateur/partoo-vs-guest-suite",
        secondary: true,
      },
      {
        id: "partoo",
        vendor: "Partoo",
        offer: "Starter et Pro",
        cents: null,
        unit: "site",
        tax: "non précisé",
        conditions: "Aucun prix publié, engagement de 12 mois.",
        source: "https://www.lafabriquedunet.fr/logiciels/comparateur/partoo-vs-guest-suite",
        secondary: true,
      },
    ],
  },
];

/** Logiciels cités par le porteur qu'ALTAIR ne couvre pas aujourd'hui : dits tels quels, jamais comptés. */
export const NOT_REPLACED: { label: string; examples: string; status: "bientot" | "hors-champ"; note: string }[] = [
  {
    label: "Réservations et plan de salle",
    examples: "Zenchef, TheFork Manager",
    status: "bientot",
    note: "Le module Réservations existe mais n'est pas encore ouvert aux membres.",
  },
  {
    label: "Reporting financier et rentabilité",
    examples: "tableaux de bord financiers",
    status: "bientot",
    note: "Résultat, bénéfice et budget arrivent avec le module Finance, relié à votre comptabilité.",
  },
  {
    label: "Maintenance et pannes",
    examples: "logiciels de GMAO",
    status: "bientot",
    note: "Le suivi des équipements et des pannes n'est pas encore ouvert.",
  },
  {
    label: "Coffre documentaire",
    examples: "gestion documentaire",
    status: "bientot",
    note: "Le module Documents n'est pas encore ouvert.",
  },
  {
    label: "Audits et inspections sur mesure",
    examples: "SafetyCulture",
    status: "hors-champ",
    note: "ALTAIR couvre l'hygiène en restauration, pas les inspections génériques multi-secteurs.",
  },
  {
    label: "Création graphique (affiches, cartes, visuels)",
    examples: "Canva",
    status: "hors-champ",
    note: "ALTAIR n'est pas un logiciel de création graphique : vos affiches et menus faits ailleurs se rangent dans Marketing › Mes fichiers.",
  },
  {
    label: "Bureautique, tâches et messagerie d'équipe",
    examples: "Microsoft 365, Notion, Trello, Monday",
    status: "hors-champ",
    note: "ALTAIR ne les remplace pas et ne le prétend pas.",
  },
];

export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id);
export const pricedRefs = (c: Category) => c.refs.filter((r): r is PriceRef & { cents: number } => r.cents !== null);
/**
 * Prix public le plus bas de la catégorie (référence prudente du calculateur), parmi les prix publiés par l'éditeur
 * lui-même ; un relevé de comparateur tiers ne sert de référence que s'il n'y en a aucun (audit ChatGPT WEB-09, v0.564).
 */
export const lowestRef = (c: Category) => {
  const own = pricedRefs(c).filter((r) => !r.secondary);
  return (own.length ? own : pricedRefs(c)).reduce((a, b) => (b.cents < a.cents ? b : a));
};
