/** Plan du site public (v0.310) : une seule source pour le menu, le pied de page, le plan du site et les tests de liens. */
import { MODULES } from "./catalog";

export const SITE_HOME = "/decouvrir";
export interface NavLink {
  href: string;
  label: string;
  hint?: string;
}

export const MODULE_LINKS: NavLink[] = MODULES.map((m) => ({
  href: `/decouvrir/modules/${m.slug}`,
  label: m.name,
  hint: m.tagline,
}));

/** Pages « Solutions » par besoin (référencement, v0.341). */
// Liste légère (le menu est un composant client) : le contenu est dans guides.ts, un test vérifie la correspondance.
export const GUIDE_LINKS: NavLink[] = [
  {
    href: "/decouvrir/solutions/logiciel-restaurant-gratuit",
    label: "Logiciel de restaurant gratuit",
    hint: "Tout-en-un, sans abonnement",
  },
  {
    href: "/decouvrir/solutions/logiciel-haccp-restaurant",
    label: "Logiciel HACCP gratuit",
    hint: "Relevés, traçabilité, nettoyage",
  },
  {
    href: "/decouvrir/solutions/planning-restaurant",
    label: "Planning restaurant gratuit",
    hint: "La semaine en quelques minutes",
  },
  {
    href: "/decouvrir/solutions/pointeuse-restaurant",
    label: "Pointeuse restaurant",
    hint: "Sur tablette, photo et signature",
  },
  {
    href: "/decouvrir/solutions/commande-fournisseurs-restaurant",
    label: "Commandes fournisseurs",
    hint: "Bon de commande, réception, inventaire",
  },
  {
    href: "/decouvrir/solutions/fiches-techniques-restaurant",
    label: "Fiches techniques et coût matière",
    hint: "Le vrai coût de chaque assiette",
  },
];

/** Pages « Alternative gratuite à … » (v0.377). Liste légère : un test vérifie la correspondance avec alternatives.ts. */
export const ALT_LINKS: NavLink[] = [
  { href: "/decouvrir/alternatives/combo", label: "Alternative gratuite à Combo", hint: "Planning et pointeuse" },
  { href: "/decouvrir/alternatives/skello", label: "Alternative gratuite à Skello", hint: "Planning et badgeuse" },
  { href: "/decouvrir/alternatives/traqfood", label: "Alternative gratuite à Traqfood", hint: "HACCP sur tablette" },
  {
    href: "/decouvrir/alternatives/yokitup",
    label: "Alternative gratuite à Yokitup",
    hint: "Commandes, stocks, fiches techniques",
  },
  { href: "/decouvrir/alternatives/backresto", label: "Alternative gratuite à BackResto", hint: "Application HACCP" },
];

export const PAGES = {
  ecosysteme: { href: "/decouvrir/ecosysteme", label: "Écosystème", hint: "Tous les modules, et ceux qui arrivent" },
  metiers: { href: "/decouvrir/metiers", label: "Solutions par métier", hint: "Du plongeur au directeur général" },
  groupes: {
    href: "/decouvrir/groupes",
    label: "Groupes de restauration",
    hint: "Plusieurs sociétés, plusieurs établissements",
  },
  comparateur: {
    href: "/decouvrir/comparateur",
    label: "Comparateur de logiciels",
    hint: "Prix publics vérifiés, avec leurs sources",
  },
  alternatives: {
    href: "/decouvrir/alternatives",
    label: "Alternatives gratuites",
    hint: "ALTAIR face à Combo, Skello, Traqfood…",
  },
  calculateur: {
    href: "/decouvrir/calculateur",
    label: "Calculateur d'économies",
    hint: "Ce que vous coûtent vos abonnements",
  },
  demonstration: {
    href: "/decouvrir/demonstration",
    label: "Démonstration",
    hint: "Essayez ALTAIR sans créer de compte",
  },
  securite: { href: "/decouvrir/securite", label: "Sécurité", hint: "Ce qui protège vos données" },
  pourquoi: { href: "/decouvrir/pourquoi", label: "Pourquoi ALTAIR ?", hint: "Gratuit, pour tous, pour toujours" },
  faq: { href: "/decouvrir/faq", label: "FAQ", hint: "Les questions que l'on nous pose" },
} as const satisfies Record<string, NavLink>;

/** Toutes les pages publiques (plan du site, test des liens). */
export const ALL_SITE_PATHS: string[] = [
  SITE_HOME,
  ...Object.values(PAGES).map((p) => p.href),
  ...MODULE_LINKS.map((m) => m.href),
  ...GUIDE_LINKS.map((g) => g.href),
  ...ALT_LINKS.map((a) => a.href),
];
