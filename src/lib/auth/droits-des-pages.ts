import { hasPermission, type Permission, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * Droits exigés EN PLUS de celui du `requirePage` d'une page (audit 360°, C08-226). Ces pages lisent aussi autre chose : à un
 * compte dont ce droit a été retiré à la main, elles répondaient par un écran d'erreur, et le menu, l'accueil et la recherche
 * les proposaient quand même. `requirePage` refuse maintenant en nommant le droit, et `droitManquant` retire le lien.
 */
export const DROITS_EN_PLUS: Record<string, readonly Permission[]> = {
  "/achats/accueil": ["stock.view"],
  "/achats/avoirs/nouvelle": ["purchases.view"],
  "/achats/catalogue": ["stock.view"],
  "/achats/commandes/nouvelle": ["purchases.view", "stock.view"],
  "/achats/etablissements": ["purchases.view"],
  "/achats/mercuriales/importer": ["purchases.view"],
  "/achats/mercuriales/recues": ["purchases.view"],
  "/administratif/postes/nouvelle": ["compliance.view"],
  "/equipe/employeur": ["team.view"],
  "/equipe/nouveau": ["team.view"],
  "/facebook/avis": ["marketing.view"],
  "/finance/benefice": ["expenses.view"],
  "/finance/budget": ["sales.view", "expenses.view"],
  "/finance/charges-fixes": ["sales.view", "expenses.view"],
  "/finance/clotures": ["sales.view", "expenses.view"],
  "/finance/mon-argent": ["expenses.view"],
  "/finance/pre-bilan": ["expenses.view"],
  "/finance/previsions": ["sales.view", "expenses.view"],
  "/finance/resultat": ["sales.view", "expenses.view"],
  "/finance/simulations": ["sales.view", "expenses.view"],
  "/haccp/alerte": ["haccp.view"],
  "/haccp/heures": ["haccp.view"],
  "/haccp/importer": ["haccp.view"],
  "/haccp/nettoyage/plan": ["haccp.view"],
  "/haccp/refroidissement/methodes": ["haccp.view"],
  "/haccp/releves": ["haccp.view"],
  "/maintenance/panne": ["maintenance.view"],
  "/menus/nouvelle": ["stock.view"],
  "/planning/signatures": ["team.view"],
  "/rh/fin-de-mois": ["team.view"],
  "/stocks/inventaires/importer": ["stock.view"],
  "/stocks/produits/nouveau": ["stock.view"],
};

/** Droits supplémentaires d'une adresse (paramètres et ancre ignorés), souvent aucun. */
export function droitsEnPlus(href: string): readonly Permission[] {
  const chemin = href.split(/[?#]/)[0]!;
  return Object.hasOwn(DROITS_EN_PLUS, chemin) ? DROITS_EN_PLUS[chemin]! : [];
}

/** Premier droit qui manque à ce compte pour ouvrir l'adresse, null quand elle s'ouvre. */
export const droitManquant = (sujet: PermissionSubject, href: string): Permission | null =>
  droitsEnPlus(href).find((p) => !hasPermission(sujet, p)) ?? null;

/**
 * Première page du module Achats qu'un compte peut ouvrir (CMD-378). L'accueil du module demande les achats ET le stock :
 * un barman (stock seul) ou la fonction « Finance » (achats seuls) y était refusé dès l'ouverture de l'appli COMMANDE, alors
 * que ses propres pages lui étaient ouvertes. Sans aucun de ces droits : l'accueil, qui explique le refus.
 */
export function premierePageAchats(sujet: PermissionSubject): string {
  const achats = hasPermission(sujet, "purchases.view");
  const stock = hasPermission(sujet, "stock.view");
  if (achats) return stock ? "/achats/accueil" : "/achats/commandes";
  if (stock) return "/stocks/inventaires";
  return hasPermission(sujet, "recipes.view") ? "/menus" : "/achats/accueil";
}

/**
 * « Commander » lit aussi le stock (quantités, produits du fournisseur) : sans ce droit, le bouton menait à un refus et le bon
 * restait vide (CMD-379). null : ce compte ne commande pas, aucun bouton.
 */
export const pageCommander = (sujet: PermissionSubject): string | null =>
  hasPermission(sujet, "purchases.manage") && !droitManquant(sujet, "/achats/catalogue") ? "/achats/catalogue" : null;

type Entree = { href: string; children?: { href: string }[] };

/** Menu sans les pages que ce compte ne pourrait pas ouvrir ; une catégorie vide disparaît, son lien suit sa première page. */
export function sansPagesRefusees<E extends Entree, C extends { href: string; entries: E[] }>(
  sujet: PermissionSubject,
  categories: readonly C[],
): C[] {
  return categories.flatMap((c) => {
    const entries = c.entries
      .filter((e) => !droitManquant(sujet, e.href))
      .map((e) => (e.children ? { ...e, children: e.children.filter((x) => !droitManquant(sujet, x.href)) } : e));
    return entries.length ? [{ ...c, entries, href: droitManquant(sujet, c.href) ? entries[0]!.href : c.href }] : [];
  });
}
