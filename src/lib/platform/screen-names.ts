import { MODULES } from "@/lib/modules/registry";
import { SUB_PAGES } from "@/lib/search/sub-pages";
import { PERSONAL_DEFS, administratifEntries } from "@/lib/shell/categories";

/** Écrans sans entrée de menu : connexion et pages publiques. */
const OTHERS: Record<string, string> = {
  "/login": "Connexion",
  "/inscription": "Inscription",
  "/mot-de-passe-oublie": "Mot de passe oublié",
  "/bienvenue": "Lien d'invitation",
  "/decouvrir": "Site public",
  "/restaurant": "Page publique d'un restaurant",
  "/reserver": "Réservation en ligne",
  "/carte": "Carte de fidélité",
};

/** Administration ALTAIR (un test vérifie que chaque page de ses onglets est ici). */
const ADMIN: Record<string, string> = {
  "/plateforme": "Clients",
  "/plateforme/:id/supprimer": "Supprimer un client",
  "/plateforme/comptes": "Comptes",
  "/plateforme/chiffres": "Chiffres clés",
  "/plateforme/abonnements": "Abonnements des membres",
  "/plateforme/abonnements/prelevements": "Prélèvements",
  "/plateforme/abonnements/impayes": "Impayés",
  "/plateforme/abonnements/reglages": "Réglages des abonnements",
  "/plateforme/couts": "Coûts",
  "/plateforme/demandes": "Demandes",
  "/plateforme/groupes": "Groupes d'établissements",
  "/plateforme/phototheque": "Photothèque produits",
  "/plateforme/achats": "Base Achats",
  "/plateforme/site": "Site",
  "/plateforme/notoriete": "Faire connaître, Google",
  "/plateforme/notoriete/reseaux": "Faire connaître, Réseaux sociaux",
  "/plateforme/notoriete/google-ads": "Faire connaître, Google Ads",
  "/plateforme/developpeurs": "Développeurs",
  "/plateforme/journal": "Journal",
  "/plateforme/securite": "Sécurité",
  "/plateforme/vitesse": "Vitesse réelle",
  "/plateforme/base-de-donnees": "Base, Tables",
  "/plateforme/base-de-donnees/:table": "Base, fiche d'une table",
  "/plateforme/base-de-donnees/sources": "Base, Sources",
  "/plateforme/base-de-donnees/qui-a-fait-quoi": "Base, Qui a fait quoi",
  "/plateforme/base-de-donnees/cube": "Base, Cube",
  "/plateforme/base-de-donnees/sante": "Base, Santé",
};

const NAMES = new Map<string, string>([
  ...MODULES.map((m) => [m.href, m.label] as const),
  ...administratifEntries().map((e) => [e.href, `Administratif : ${e.label}`] as const),
  ...Object.values(SUB_PAGES).flatMap((list) => list.map((p) => [p.href, p.label] as const)),
  ...Object.entries(PERSONAL_DEFS).map(([href, d]) => [href, d.label] as const),
  ...Object.entries(OTHERS),
  ...Object.entries(ADMIN).map(([href, label]) => [href, `Admin ALTAIR : ${label}`] as const),
]);

/**
 * Nom d'un écran tel qu'il est écrit dans ALTAIR, pour les mesures rangées par adresse. Une fiche prend le nom de sa liste
 * (« /plateforme/groupes/:id » → « Groupes, une fiche »). Écran sans nom connu : null, son adresse suffit.
 */
export function screenName(route: string): string | null {
  const exact = NAMES.get(route);
  if (exact) return exact;
  const list = /^(.+)\/:(?:id|n|jeton)$/.exec(route)?.[1];
  const parent = list && NAMES.get(list);
  return parent ? `${parent}, une fiche` : null;
}
