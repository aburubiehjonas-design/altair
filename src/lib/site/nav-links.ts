/**
 * Liens légers du site public (menu, pied de page) sans le catalogue : l'en-tête est un composant client, il n'emporte
 * plus les 40 Ko de textes de `catalog.ts` dans le JavaScript de chaque page (optimisation du site vitrine, v0.686).
 */
import { offerShown } from "@/lib/billing/switch";

export const SITE_HOME = "/decouvrir";
export interface NavLink {
  href: string;
  label: string;
  hint?: string;
}

/** Pages « Solutions » par besoin (référencement, v0.341). */
// Liste légère (le menu est un composant client) : le contenu est dans guides.ts, un test vérifie la correspondance.
export const GUIDE_LINKS: NavLink[] = [
  {
    href: "/decouvrir/solutions/logiciel-restaurant",
    label: "Logiciel de restaurant tout-en-un",
    hint: "HACCP, équipe, achats, au même endroit",
  },
  {
    href: "/decouvrir/solutions/logiciel-haccp-restaurant",
    label: "Logiciel HACCP",
    hint: "Relevés, traçabilité, nettoyage",
  },
  {
    href: "/decouvrir/solutions/planning-restaurant",
    label: "Planning restaurant",
    hint: "La semaine en quelques minutes",
  },
  {
    href: "/decouvrir/solutions/pointeuse-restaurant",
    label: "Pointeuse restaurant",
    hint: "Sur tablette, sans badge ni code",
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

export const PAGES = {
  ecosysteme: { href: "/decouvrir/ecosysteme", label: "Écosystème", hint: "Tous les modules, et ceux qui arrivent" },
  ialtair: { href: "/decouvrir/ia-ltair", label: "IA.LTAIR", hint: "Posez une question à votre restaurant" },
  metiers: { href: "/decouvrir/metiers", label: "Solutions par métier", hint: "Du plongeur au directeur général" },
  groupes: {
    href: "/decouvrir/groupes",
    label: "Groupes de restauration",
    hint: "Plusieurs sociétés, plusieurs établissements",
  },
  demonstration: {
    href: "/decouvrir/demonstration",
    label: "Démonstration",
    hint: "Essayez ALTAIR sans créer de compte",
  },
  tarifs: { href: "/decouvrir/tarifs", label: "Tarifs", hint: "Un seul prix, tous les modules" },
  securite: { href: "/decouvrir/securite", label: "Sécurité", hint: "Ce qui protège vos données" },
  pourquoi: {
    href: "/decouvrir/pourquoi",
    label: "Pourquoi ALTAIR\u00a0?",
    hint: "Créé par un restaurateur, pour tous",
  },
  faq: { href: "/decouvrir/faq", label: "FAQ", hint: "Les questions que l'on nous pose" },
  conseils: {
    href: "/decouvrir/conseils",
    label: "Conseils pratiques",
    hint: "Hygiène, équipe, achats : les règles expliquées",
  },
} as const satisfies Record<string, NavLink>;

/** Pages montrées et mises au plan du site : la page Tarifs disparaît quand l'offre payante est masquée. */
export const shownPages = (list: readonly NavLink[]): NavLink[] =>
  list.filter((p) => p.href !== PAGES.tarifs.href || offerShown());

/** Écrire ou téléphoner à ALTAIR : page publique, hors du plan de /decouvrir (elle sert aussi aux applications des stores). */
export const CONTACT = { href: "/assistance", label: "Nous contacter" } as const satisfies NavLink;
