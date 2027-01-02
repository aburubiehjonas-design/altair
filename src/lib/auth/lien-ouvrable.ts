import { droitManquant } from "@/lib/auth/droits-des-pages";
import { canReadPayroll, hasPermission, type Permission, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * Liens vers une page réservée, montrés depuis une page ouverte à plus de monde (audit 360°, chantier 11) : le comptable, la
 * RH, le chef ou un compte en lecture seule tombaient sur « Accès refusé ». Chaque ligne donne le droit exigé par la page (le même
 * que son `requirePage`, un test le vérifie) et, s'il y en a une, la page de lecture équivalente. `ou` : second droit qui
 * suffit aussi, pour une page qui fait le contrôle elle-même. Toute adresse citée par une réponse d'IA.LTAIR y figure (C11-182,
 * un test l'impose).
 */
export const PAGES_RESERVEES: readonly { page: string; droit: Permission; ou?: Permission; lecture?: string }[] = [
  { page: "/pointeuse/emargement", droit: "clock.manage", lecture: "/rh/presence" },
  { page: "/pointeuse/borne", droit: "clock.kiosk" },
  { page: "/planning/signatures", droit: "team.manage", lecture: "/planning" },
  { page: "/marketing-aujourdhui/publicite", droit: "marketing.view" },
  { page: "/haccp/releves", droit: "haccp.record", lecture: "/haccp/temperatures" },
  { page: "/haccp/receptions/nouvelle", droit: "haccp.record", lecture: "/haccp/receptions" },
  { page: "/haccp/heures", droit: "haccp.manage" },
  { page: "/administration/jours", droit: "haccp.manage" },
  { page: "/haccp/historique", droit: "haccp.view" },
  { page: "/haccp/nuisibles", droit: "haccp.view" },
  { page: "/haccp/personnel", droit: "haccp.view" },
  { page: "/haccp/pms", droit: "haccp.view" },
  { page: "/rh/controle", droit: "team.view" },
  { page: "/rh/presence", droit: "team.view" },
  { page: "/rh/objectifs", droit: "team.view" },
  { page: "/rh/masse-salariale", droit: "team.view" },
  // Comptes limités à un seul module (chantier 08, C08-081).
  { page: "/planning", droit: "team.view" },
  { page: "/stocks/ratio-matiere", droit: "stock.view" },
  { page: "/administratif/ventes/qcm", droit: "compliance.view" },
  { page: "/administration", droit: "structure.view" },
  { page: "/reputation", droit: "reviews.view" },
  { page: "/reputation/actualites", droit: "reviews.view" },
  { page: "/reputation/photos", droit: "reviews.view" },
  { page: "/facebook/avis", droit: "reviews.view" },
  // Pages nommées par les réponses d'IA.LTAIR, ouvert à toute l'équipe (chantier 06, C06-323).
  { page: "/administratif", droit: "compliance.view" },
  // Affiches du personnel pour les RH, toutes les affiches avec la conformité (C06-333).
  { page: "/administratif/affichage", droit: "compliance.view", ou: "team.view" },
  { page: "/administratif/annuaire", droit: "compliance.view" },
  { page: "/administratif/controles", droit: "compliance.view" },
  { page: "/administratif/documents", droit: "compliance.view" },
  { page: "/administratif/pannes", droit: "maintenance.view" },
  { page: "/administratif/pannes/couts", droit: "maintenance.view" },
  { page: "/administratif/securite", droit: "compliance.view" },
  { page: "/rh/duerp", droit: "compliance.view" },
  { page: "/rh", droit: "team.view" },
  { page: "/rh/absences", droit: "team.view" },
  { page: "/equipe", droit: "team.view" },
  { page: "/equipe/conges", droit: "team.view" },
  { page: "/equipe/demandes", droit: "team.view" },
  { page: "/equipe/nouveau", droit: "team.manage" },
  { page: "/maintenance/panne", droit: "maintenance.report" },
  { page: "/achats", droit: "purchases.view" },
  { page: "/achats/commandes", droit: "purchases.view" },
  { page: "/achats/avoirs", droit: "purchases.view" },
  { page: "/achats/prix", droit: "purchases.view" },
  { page: "/achats/prix/hausses", droit: "purchases.view" },
  { page: "/achats/receptions", droit: "purchases.view" },
  { page: "/fournisseurs", droit: "purchases.view" },
  { page: "/menus", droit: "recipes.view" },
  { page: "/stocks", droit: "stock.view" },
  { page: "/stocks/pertes", droit: "stock.view" },
  { page: "/ventes", droit: "sales.view" },
  { page: "/ventes/analyse", droit: "sales.view" },
  { page: "/ventes/caisse", droit: "sales.view" },
  { page: "/banque", droit: "bank.view" },
  { page: "/banque/operations", droit: "bank.view" },
  { page: "/finance/charges", droit: "expenses.view" },
  { page: "/finance/resultat", droit: "finance.view" },
  { page: "/finance/benefice", droit: "finance.view" },
  { page: "/finance/simulations", droit: "finance.view" },
  { page: "/finance/masse-salariale", droit: "finance.view" },
  { page: "/haccp", droit: "haccp.view" },
  { page: "/haccp/allergenes", droit: "haccp.view" },
  { page: "/haccp/etiquettes", droit: "haccp.view" },
  { page: "/haccp/nettoyage", droit: "haccp.view" },
  { page: "/haccp/receptions", droit: "haccp.view" },
  { page: "/haccp/temperatures", droit: "haccp.view" },
  { page: "/reservations-google", droit: "reservations.view" },
  { page: "/clients", droit: "customers.view" },
  { page: "/administration/membres", droit: "members.manage" },
  { page: "/finance", droit: "finance.view" },
  { page: "/finance/a-payer", droit: "finance.view" },
  { page: "/finance/budget", droit: "finance.view" },
  { page: "/finance/comptable", droit: "accounting.view" },
  { page: "/finance/pre-bilan", droit: "finance.view" },
  { page: "/finance/previsions", droit: "finance.view" },
  { page: "/haccp/decongelation", droit: "haccp.view" },
  { page: "/haccp/huiles", droit: "haccp.view" },
  { page: "/haccp/rappels", droit: "haccp.view" },
  { page: "/haccp/refroidissement", droit: "haccp.view" },
  { page: "/haccp/temperatures-produit", droit: "haccp.view" },
  { page: "/marketing", droit: "marketing.view" },
  { page: "/planning/proposition", droit: "team.view" },
  { page: "/pointeuse", droit: "clock.view" },
  { page: "/reseaux-sociaux/idees", droit: "marketing.view" },
  { page: "/rh/acomptes", droit: "team.sensitive" },
  { page: "/ventes/tickets", droit: "sales.view" },
  // Pages ouvertes par une notification (C07-228).
  { page: "/achats/commandes/recurrentes", droit: "purchases.view" },
  { page: "/achats/etablissements", droit: "stock.view" },
  { page: "/achats/mercuriales/recues", droit: "stock.view" },
  { page: "/haccp/suivi", droit: "haccp.view" },
  // Toutes les autres adresses citées par IA.LTAIR (C11-182).
  { page: "/achats/budgets", droit: "purchases.view" },
  { page: "/achats/catalogue", droit: "purchases.view" },
  { page: "/achats/comparatif", droit: "purchases.view" },
  { page: "/banque/import", droit: "bank.manage" },
  { page: "/banque/mouvements", droit: "bank.view" },
  { page: "/banque/pennylane", droit: "bank.view" },
  { page: "/banque/previsions", droit: "bank.view" },
  { page: "/equipe/emails", droit: "team.view" },
  { page: "/finance/abonnements", droit: "finance.view" },
  { page: "/finance/charges-fixes", droit: "finance.view" },
  { page: "/finance/clotures", droit: "finance.view" },
  { page: "/finance/commissions", droit: "finance.view" },
  { page: "/finance/comptable/ecritures", droit: "accounting.view" },
  { page: "/finance/comptable/exports", droit: "finance.view" },
  { page: "/finance/factures/clients", droit: "finance.view" },
  { page: "/finance/mon-argent", droit: "finance.view" },
  { page: "/groupes", droit: "reservations.view" },
  { page: "/haccp/actions-correctives", droit: "haccp.view" },
  { page: "/haccp/checklists", droit: "haccp.view" },
  { page: "/haccp/controle-officiel", droit: "haccp.view" },
  { page: "/haccp/laboratoire", droit: "haccp.view" },
  { page: "/haccp/sondes", droit: "haccp.view" },
  { page: "/haccp/thermometres", droit: "haccp.view" },
  { page: "/haccp/tracabilite", droit: "haccp.view" },
  { page: "/haccp/tracabilite/lot", droit: "haccp.view" },
  { page: "/haccp/visite-blanche", droit: "haccp.view" },
  { page: "/haccp/groupe", droit: "haccp.view" },
  { page: "/haccp/etiquettes/conservation", droit: "haccp.view" },
  { page: "/menus/correspondances", droit: "recipes.view" },
  { page: "/menus/repas-personnel", droit: "recipes.view" },
  { page: "/referencement", droit: "marketing.view" },
  { page: "/reseaux-sociaux/statistiques", droit: "marketing.view" },
  { page: "/rh/conges", droit: "team.view" },
  { page: "/rh/transports", droit: "team.view" },
  { page: "/stocks/dates-limites", droit: "stock.view" },
  { page: "/stocks/ecarts", droit: "stock.view" },
  { page: "/stocks/inventaires", droit: "stock.view" },
  { page: "/ventes/serveurs", droit: "sales.view" },
];

/** Pages dont le contrôle ne tient pas en un `requirePage` : la règle qu'elles appliquent elles-mêmes (C11-182). */
const REGLES_PROPRES: Record<string, (ctx: PermissionSubject) => boolean> = {
  // Pour un restaurant, l'adresse mène à « Factures » de Finance (C11-181).
  "/achats/factures": (ctx) => hasPermission(ctx, "finance.view"),
  // Compte partagé d'une tablette de cuisine : pas d'espace personnel.
  "/mon-planning": (ctx) => hasPermission(ctx, "self.view"),
  "/reseaux-sociaux": (ctx) => hasPermission(ctx, "marketing.view"),
  "/rh/fin-de-mois": canReadPayroll,
};

/** Fiches ouvertes par une notification, « x » pour leur identifiant : le droit de leur `requirePage` (un test le vérifie, C07-228). */
export const FICHES: readonly { fiche: RegExp; page: string; droit: Permission }[] = [
  { fiche: /^\/equipe\/[^/]+$/, page: "/equipe/[id]", droit: "team.view" },
  { fiche: /^\/achats\/commandes\/[^/]+$/, page: "/achats/commandes/[id]", droit: "purchases.view" },
  { fiche: /^\/achats\/avoirs\/[^/]+$/, page: "/achats/avoirs/[id]", droit: "purchases.view" },
  { fiche: /^\/maintenance\/pannes\/[^/]+$/, page: "/maintenance/pannes/[id]", droit: "maintenance.view" },
  { fiche: /^\/administratif\/controles\/[^/]+$/, page: "/administratif/controles/[code]", droit: "compliance.view" },
  { fiche: /^\/reputation\/[^/]+$/, page: "/reputation/[id]", droit: "reviews.view" },
];

/**
 * Lien d'une notification pour cette personne (C07-228) : null si la page lui répondrait « Accès refusé ». Elle garde
 * l'information. Accès « HACCP » ou « Commande » seul : tout Mon planning lui est refusé (C16-249).
 */
export function lienDeNotification(sujet: PermissionSubject, href: string): string | null {
  const chemin = href.split(/[?#]/)[0]!;
  if (chemin.startsWith("/mon-planning")) return hasPermission(sujet, "self.view") ? href : null;
  const connue = PAGES_RESERVEES.some((r) => r.page === chemin);
  const f = connue ? undefined : FICHES.find((x) => x.fiche.test(chemin));
  if (f && !hasPermission(sujet, f.droit)) return null;
  return lienOuvrable(sujet, href);
}

/** L'adresse à ouvrir pour ce compte : la même, sa version de lecture, ou null quand aucune page ne s'ouvrirait. */
export function lienOuvrable(ctx: PermissionSubject, href: string): string | null {
  const chemin = href.split(/[?#]/)[0]!;
  const r = PAGES_RESERVEES.find((x) => x.page === chemin);
  if (!r) {
    const regle = Object.hasOwn(REGLES_PROPRES, chemin) ? REGLES_PROPRES[chemin] : undefined;
    return droitManquant(ctx, href) || (regle && !regle(ctx)) ? null : href;
  }
  const permis = hasPermission(ctx, r.droit) || (!!r.ou && hasPermission(ctx, r.ou));
  if (permis && !droitManquant(ctx, href)) return href;
  return r.lecture ? lienOuvrable(ctx, r.lecture + href.slice(chemin.length)) : null;
}
