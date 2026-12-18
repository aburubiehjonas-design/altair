/**
 * Pages « Alternative gratuite à … » du site public (v0.377, référencement face aux logiciels payants).
 *
 * RÈGLES (publicité comparative, art. L122-1 du Code de la consommation, et demande du porteur 12/12/2026) :
 * - on compare des besoins identiques, sur des éléments vérifiables : prix publics et fonctions annoncées par une source
 *   citée et datée (`sources`, `ALT_CHECKED`). Rien n'est affirmé sur un logiciel concurrent sans source ;
 * - aucun dénigrement, aucun logo ni charte d'un concurrent, aucune note ni avis, aucun nombre d'utilisateurs ;
 * - chaque page dit aussi, sans détour, ce que le concurrent fait et qu'ALTAIR ne fait pas (`theyDo`) ;
 * - les fonctions d'ALTAIR citées sont celles de `catalog.ts` / `guides.ts`, déjà vérifiées dans l'application ;
 * - les marques citées appartiennent à leurs propriétaires ; ALTAIR n'est ni affilié ni partenaire.
 * Avant de modifier un prix : relire la source et changer `ALT_CHECKED`.
 */
import type { ModuleSlug } from "./catalog";

export const ALT_CHECKED = "2026-12-12";
export const ALT_CHECKED_LABEL = "12 décembre 2026";

export interface AltRow {
  /** Besoin comparé. */
  need: string;
  altair: string;
  /** Ce que dit la source sur le concurrent, rien de plus. */
  them: string;
}

export interface Alternative {
  slug: string;
  vendor: string;
  /** Lien court (menu, pied de page). */
  label: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  lead: string;
  module: ModuleSlug;
  /** Ce qu'est le logiciel, dit de façon neutre d'après sa source. */
  whatItIs: string;
  rows: AltRow[];
  /** Ce que le concurrent propose et qu'ALTAIR ne fait pas aujourd'hui. */
  theyDo: string[];
  /** Ce qu'ALTAIR réunit en plus, dans le même compte (fonctions d'ALTAIR seulement). */
  plus: string[];
  faq: { q: string; a: string }[];
  sources: { label: string; url: string }[];
}

const PLUS_HACCP =
  "HACCP : relevés de température, contrôle à réception, plan de nettoyage, traçabilité par photo d'étiquette, étiquettes de date limite.";
const PLUS_RH =
  "RH & Planning : planning de la semaine, pointeuse sur tablette avec photo et signature, fiches salariés, contrats, congés, export mensuel pour le comptable.";
const PLUS_ACHATS =
  "Achats : commandes fournisseurs avec bon de commande par e-mail, réceptions, demandes d'avoir, inventaires chiffrés, fiches techniques.";
const PLUS_MARKETING =
  "Marketing : avis et fiche Google, Instagram et Facebook, newsletter, carte de fidélité, menus et affiches rangés.";

export const ALTERNATIVES: Alternative[] = [
  {
    slug: "combo",
    vendor: "Combo",
    label: "Alternative gratuite à Combo",
    module: "rh-planning",
    metaTitle: "Alternative gratuite à Combo : planning et pointeuse restaurant à 0 €",
    metaDescription:
      "Vous cherchez une alternative gratuite à Combo ? ALTAIR fait le planning, la pointeuse sur tablette, les contrats et l'export comptable de votre restaurant, à 0 €, sans abonnement ni carte bancaire.",
    h1: "Une alternative gratuite à Combo pour le planning de votre restaurant.",
    lead: "Planning de la semaine, pointeuse sur tablette, contrats et export pour le comptable : ALTAIR couvre l'essentiel de la gestion d'équipe en restauration, gratuitement et pour toujours.",
    whatItIs:
      "Combo est un logiciel de planning et de gestion du personnel pour la restauration, facturé par établissement et par mois, avec des options payées par salarié.",
    rows: [
      {
        need: "Prix du planning",
        altair: "0 €, sans limite de salariés ni d'établissements.",
        them: "Offre Time : 68 € HT par établissement et par mois, prix variable selon le nombre de salariés actifs.",
      },
      {
        need: "Signature électronique et congés avancés",
        altair: "Inclus : signature du planning et des contrats en ligne, suivi des congés.",
        them: "Dans l'offre People : 89 € HT par établissement et par mois.",
      },
      {
        need: "Pointeuse",
        altair: "Incluse : sur la tablette de l'établissement, avec photo et signature.",
        them: "Option à 2 € HT par salarié et par mois.",
      },
      {
        need: "Paie",
        altair: "ALTAIR ne fait pas la paie : il prépare l'export des heures et des absences pour votre comptable.",
        them: "Option Combo Pay, paie intégrée avec DSN : 19 € HT par salarié et par mois.",
      },
      { need: "Essai", altair: "Pas d'essai : le compte reste gratuit.", them: "Essai gratuit de 7 jours." },
    ],
    theyDo: [
      "La paie intégrée avec DSN (option payante) : ALTAIR prépare seulement l'export pour le comptable.",
      "Des ratios de productivité en temps réel reliés à la caisse.",
      "Un assistant pour les questions RH et paie, et une API ouverte aux partenaires.",
    ],
    plus: [PLUS_HACCP, PLUS_ACHATS, PLUS_MARKETING],
    faq: [
      {
        q: "ALTAIR est-il vraiment gratuit, comparé à Combo ?",
        a: "Oui. ALTAIR ne demande ni abonnement ni carte bancaire, quel que soit le nombre de salariés ou d'établissements. Il ne sera jamais payant.",
      },
      {
        q: "ALTAIR fait-il la paie comme Combo Pay ?",
        a: "Non. ALTAIR prépare un export mensuel clair des heures, des absences et des variables, que vous transmettez à votre comptable.",
      },
      {
        q: "Puis-je passer de Combo à ALTAIR sans tout arrêter ?",
        a: "Oui. Créez votre compte, ajoutez vos salariés et préparez une semaine de planning dans ALTAIR avant de résilier votre abonnement actuel.",
      },
    ],
    sources: [{ label: "Tarifs Combo relevés par LEPTIDIGITAL", url: "https://www.leptidigital.fr/logiciels/combo/" }],
  },
  {
    slug: "skello",
    vendor: "Skello",
    label: "Alternative gratuite à Skello",
    module: "rh-planning",
    metaTitle: "Alternative gratuite à Skello : planning et badgeuse restaurant à 0 €",
    metaDescription:
      "Une alternative gratuite à Skello pour votre restaurant : planning de la semaine, pointeuse sur tablette avec photo et signature, contrats, congés et export comptable dans ALTAIR, à 0 €, sans engagement.",
    h1: "Une alternative gratuite à Skello, pensée pour la restauration.",
    lead: "Faites le planning, pointez sur tablette et préparez la fin de mois sans abonnement. ALTAIR est gratuit, pour toujours, et réunit aussi l'hygiène et les achats de votre restaurant.",
    whatItIs:
      "Skello est un logiciel de planning, de badgeuse et de gestion RH proposé en plusieurs offres mensuelles, avec un service de paie en option.",
    rows: [
      {
        need: "Prix du planning",
        altair: "0 €, sans limite de salariés.",
        them: "Planning Standard dès 79 € par mois, Planning Max dès 109 € par mois.",
      },
      {
        need: "Pointeuse ou badgeuse",
        altair: "Incluse : pointage sur tablette avec photo et signature.",
        them: "Badgeuse Standard dès 59 € par mois, Badgeuse Max dès 89 € par mois.",
      },
      {
        need: "Planning et badgeuse ensemble",
        altair: "0 €.",
        them: "Offre Duo dès 99 € par mois (Duo Max dès 129 €).",
      },
      {
        need: "Paie",
        altair: "ALTAIR ne fait pas la paie : il prépare l'export pour votre comptable.",
        them: "Service de paie à 20 € par mois et par salarié.",
      },
      {
        need: "Engagement",
        altair: "Aucun : rien à résilier.",
        them: "10 % de réduction avec un engagement annuel ; essai gratuit de 14 jours.",
      },
    ],
    theyDo: [
      "Un service de paie (option payante) : ALTAIR ne fait pas la paie.",
      "Un module de recrutement et un accompagnement RH (offres payantes).",
      "Une offre Enterprise pour les très grandes équipes, sur devis.",
    ],
    plus: [PLUS_HACCP, PLUS_ACHATS, PLUS_MARKETING],
    faq: [
      {
        q: "Qu'est-ce qu'ALTAIR a de commun avec Skello ?",
        a: "Le planning de la semaine, le pointage des heures et l'export pour la fin de mois. ALTAIR les propose gratuitement, sans engagement.",
      },
      {
        q: "Les prix de Skello sont-ils hors taxes ?",
        a: "La page de tarifs de Skello indique des prix « dès » par mois sans préciser HT ou TTC ; nous les reprenons tels quels.",
      },
      {
        q: "Mes salariés ont-ils une application ?",
        a: "Oui : Mon planning, gratuite, montre à chacun ses shifts sur son téléphone et lui permet de signer son planning.",
      },
    ],
    sources: [{ label: "Page de tarifs Skello", url: "https://www.skello.io/pricing" }],
  },
  {
    slug: "traqfood",
    vendor: "Traqfood",
    label: "Alternative gratuite à Traqfood",
    module: "haccp",
    metaTitle: "Alternative gratuite à Traqfood : logiciel HACCP restaurant à 0 €",
    metaDescription:
      "Une alternative gratuite à Traqfood : avec ALTAIR, relevés de température, contrôle à réception, plan de nettoyage, traçabilité et étiquettes sur tablette, sans abonnement et sans limite d'utilisateurs.",
    h1: "Une alternative gratuite à Traqfood pour votre HACCP.",
    lead: "Relevés de température, réceptions, nettoyage, traçabilité et étiquettes : le module HACCP d'ALTAIR tient votre plan de maîtrise sanitaire sur tablette, gratuitement et sans limite d'utilisateurs.",
    whatItIs:
      "Traqfood est une solution HACCP pour la restauration, proposée en abonnement mensuel ou annuel, avec du matériel et un accompagnement selon l'offre.",
    rows: [
      {
        need: "Prix",
        altair: "0 €.",
        them: "Starter : 19,99 € HT par mois en annuel (24,99 € HT au mois). Manager : 39,99 € HT par mois en annuel (44,99 € HT au mois).",
      },
      {
        need: "Utilisateurs",
        altair: "Illimités, sans supplément.",
        them: "Starter : 2 utilisateurs. Manager : utilisateurs illimités.",
      },
      {
        need: "Plusieurs établissements",
        altair: "Inclus, avec des accès par établissement et par module.",
        them: "Gestion multisite dans l'offre Manager.",
      },
      {
        need: "Contrôle sanitaire",
        altair:
          "Historique exportable, dossier HACCP en PDF, accès en lecture seule pour l'inspecteur par lien ou QR code.",
        them: "Non détaillé dans la grille de tarifs consultée.",
      },
    ],
    theyDo: [
      "Du matériel fourni avec l'abonnement, garanti, avec remplacement sous 24 heures dans l'offre Manager.",
      "La configuration du point de vente par leurs équipes et une assistance téléphonique illimitée (offre Manager).",
      "ALTAIR ne fournit pas de matériel : vous utilisez votre propre tablette.",
    ],
    plus: [PLUS_RH, PLUS_ACHATS, PLUS_MARKETING],
    faq: [
      {
        q: "ALTAIR remplace-t-il un classeur HACCP comme Traqfood ?",
        a: "Oui : relevés, réceptions, nettoyage, traçabilité et étiquettes sont tenus sur tablette, horodatés et signés, et le dossier sort en PDF le jour du contrôle.",
      },
      {
        q: "Faut-il acheter une tablette ?",
        a: "Une tablette ou un téléphone récent avec un navigateur suffit. ALTAIR ne vend pas de matériel.",
      },
      { q: "Combien d'utilisateurs puis-je ajouter ?", a: "Autant que vous voulez, gratuitement." },
    ],
    sources: [{ label: "Page de tarifs Traqfood", url: "https://traqfood.com/" }],
  },
  {
    slug: "yokitup",
    vendor: "Yokitup",
    label: "Alternative gratuite à Yokitup",
    module: "achats",
    metaTitle: "Alternative gratuite à Yokitup : commandes, stocks et fiches techniques",
    metaDescription:
      "Une alternative gratuite à Yokitup : dans ALTAIR, commandes fournisseurs avec bon de commande par e-mail, réceptions, inventaires chiffrés et fiches techniques sont gratuits, sans abonnement par site.",
    h1: "Une alternative gratuite à Yokitup pour vos commandes et vos stocks.",
    lead: "Commandes fournisseurs, réceptions, inventaires et fiches techniques : dans ALTAIR, tout le module Achats est gratuit, y compris les commandes, pour chaque établissement.",
    whatItIs:
      "Yokitup est un logiciel de gestion des stocks, des commandes et des fiches techniques pour la restauration, avec une offre gratuite Lite et une offre complète payante par site.",
    rows: [
      {
        need: "Fiches techniques, allergènes, inventaires",
        altair: "Inclus, gratuits.",
        them: "Inclus dans l'offre Lite, gratuite.",
      },
      {
        need: "Commandes fournisseurs",
        altair: "Incluses, gratuites : bon de commande PDF envoyé par e-mail au fournisseur.",
        them: "Réservées à l'offre payante.",
      },
      { need: "Prix de l'offre complète", altair: "0 €.", them: "159 € par mois et par site, sans engagement." },
      {
        need: "Réception des livraisons",
        altair:
          "Contrôle sur tablette, écarts notés ligne par ligne, demande d'avoir préparée, même contrôle repris dans le registre HACCP.",
        them: "Non détaillé dans la source consultée.",
      },
    ],
    theyDo: [
      "Yokitup propose déjà une offre gratuite (Lite) pour les fiches techniques et les inventaires.",
      "Une démonstration accompagnée avant de souscrire l'offre complète.",
      "ALTAIR n'est pas encore relié à la caisse : le stock théorique ne se déduit pas des ventes.",
    ],
    plus: [PLUS_HACCP, PLUS_RH, PLUS_MARKETING],
    faq: [
      {
        q: "Quelle différence avec l'offre gratuite de Yokitup ?",
        a: "Dans ALTAIR, les commandes fournisseurs, les réceptions et les demandes d'avoir sont gratuites aussi, en plus des fiches techniques et des inventaires.",
      },
      {
        q: "Mes fournisseurs doivent-ils utiliser ALTAIR ?",
        a: "Non : ils reçoivent un bon de commande PDF par e-mail, comme d'habitude.",
      },
      {
        q: "ALTAIR calcule-t-il le coût de mes plats ?",
        a: "Oui : le coût par portion des fiches techniques s'appuie sur vos prix d'achat dans ALTAIR.",
      },
    ],
    sources: [
      {
        label: "Tarifs relevés par Hackceleration (logiciels de gestion de restaurant)",
        url: "https://hackceleration.com/fr/labs/meilleur/logiciel-gestion-restaurant",
      },
    ],
  },
  {
    slug: "backresto",
    vendor: "BackResto",
    label: "Alternative gratuite à BackResto",
    module: "haccp",
    metaTitle: "Alternative gratuite à BackResto : application HACCP restaurant à 0 €",
    metaDescription:
      "Une alternative gratuite à BackResto : l'HACCP d'ALTAIR sur tablette (températures, réceptions, nettoyage, traçabilité, étiquettes) sans abonnement, avec en plus planning, pointeuse et commandes.",
    h1: "Une alternative gratuite à BackResto pour votre HACCP.",
    lead: "Les relevés, les réceptions, le nettoyage et la traçabilité sur tablette, sans abonnement. Et dans le même compte, le planning, la pointeuse et les commandes fournisseurs.",
    whatItIs:
      "BackResto est une application HACCP créée par un restaurateur : températures, traçabilité, contrôle des livraisons et plan de nettoyage, avec des sondes connectées et une imprimante d'étiquettes en option.",
    rows: [
      {
        need: "Prix",
        altair: "0 €.",
        them: "Dès 14,90 € HT par mois avec engagement d'un an, ou 19,90 € HT par mois sans engagement.",
      },
      { need: "Utilisateurs", altair: "Illimités.", them: "Illimités." },
      {
        need: "Sondes connectées",
        altair: "Pas de sondes vendues par ALTAIR.",
        them: "En option : 30 € HT par mois pour 3 sondes, puis 5 € HT par sonde.",
      },
      {
        need: "Étiquettes de date limite",
        altair: "Étiquettes prêtes à imprimer sur votre imprimante.",
        them: "Imprimante d'étiquettes en option : 279,90 € HT.",
      },
      {
        need: "Au-delà de l'HACCP",
        altair: "Planning, pointeuse, commandes fournisseurs et avis Google dans le même compte, gratuits.",
        them: "Application consacrée à l'HACCP.",
      },
    ],
    theyDo: [
      "Des sondes de température connectées avec alertes (option payante).",
      "Une imprimante d'étiquettes fournie (achat en option).",
      "Une offre d'essai de 14 jours, formation et mise en place incluses dans l'abonnement.",
    ],
    plus: [PLUS_RH, PLUS_ACHATS, PLUS_MARKETING],
    faq: [
      {
        q: "ALTAIR propose-t-il des sondes connectées comme BackResto ?",
        a: "ALTAIR ne vend pas de sondes. Les relevés se font sur la tablette, en quelques secondes, horodatés et signés.",
      },
      {
        q: "Le module HACCP d'ALTAIR est-il complet ?",
        a: "Il couvre les relevés de température, le refroidissement rapide, le contrôle à réception, le plan de nettoyage, la traçabilité, les étiquettes, les huiles et les listes de contrôle.",
      },
      {
        q: "Est-ce vraiment gratuit ?",
        a: "Oui, sans abonnement, sans limite d'utilisateurs et sans carte bancaire. ALTAIR ne sera jamais payant.",
      },
    ],
    sources: [
      {
        label: "Fiche BackResto sur Digital Restaurateur",
        url: "https://www.digital-restaurateur.fr/solutions/backresto",
      },
    ],
  },
];

export const alternativeBySlug = (slug: string) => ALTERNATIVES.find((a) => a.slug === slug);
export const alternativePath = (slug: string) => `/decouvrir/alternatives/${slug}`;
