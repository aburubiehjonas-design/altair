import { droitManquant } from "@/lib/auth/droits-des-pages";
import { hasPermission, type Permission, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * Liens vers une page réservée, montrés depuis une page ouverte à plus de monde (audit 360°, chantier 11) : le comptable, la
 * RH, le chef ou un compte en lecture seule tombaient sur « Accès refusé ». Chaque ligne donne le droit exigé par la page (le même
 * que son `requirePage`, un test le vérifie) et, s'il y en a une, la page de lecture équivalente. `ou` : second droit qui
 * suffit aussi, pour une page qui fait le contrôle elle-même.
 */
export const PAGES_RESERVEES: readonly { page: string; droit: Permission; ou?: Permission; lecture?: string }[] = [
  { page: "/pointeuse/emargement", droit: "clock.manage", lecture: "/rh/presence" },
  { page: "/pointeuse/borne", droit: "clock.kiosk" },
  { page: "/planning/signatures", droit: "team.manage", lecture: "/planning" },
  { page: "/marketing-aujourdhui/publicite", droit: "marketing.view" },
  { page: "/haccp/releves", droit: "haccp.record", lecture: "/haccp/temperatures" },
  { page: "/haccp/receptions/nouvelle", droit: "haccp.record", lecture: "/haccp/receptions" },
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
];

/** L'adresse à ouvrir pour ce compte : la même, sa version de lecture, ou null quand aucune page ne s'ouvrirait. */
export function lienOuvrable(ctx: PermissionSubject, href: string): string | null {
  const chemin = href.split(/[?#]/)[0]!;
  const r = PAGES_RESERVEES.find((x) => x.page === chemin);
  if (!r) return droitManquant(ctx, href) ? null : href;
  const permis = hasPermission(ctx, r.droit) || (!!r.ou && hasPermission(ctx, r.ou));
  if (permis && !droitManquant(ctx, href)) return href;
  return r.lecture ? lienOuvrable(ctx, r.lecture + href.slice(chemin.length)) : null;
}
