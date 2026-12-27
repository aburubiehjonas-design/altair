import { droitManquant } from "@/lib/auth/droits-des-pages";
import { hasPermission, type Permission, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * Liens vers une page réservée, montrés depuis une page ouverte à plus de monde (audit 360°, chantier 11) : le comptable, la
 * RH, le chef ou un compte en lecture seule tombaient sur « Accès refusé ». Chaque ligne donne le droit exigé par la page (le même
 * que son `requirePage`, un test le vérifie) et, s'il y en a une, la page de lecture équivalente.
 */
export const PAGES_RESERVEES: readonly { page: string; droit: Permission; lecture?: string }[] = [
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
];

/** L'adresse à ouvrir pour ce compte : la même, sa version de lecture, ou null quand aucune page ne s'ouvrirait. */
export function lienOuvrable(ctx: PermissionSubject, href: string): string | null {
  const chemin = href.split(/[?#]/)[0]!;
  const r = PAGES_RESERVEES.find((x) => x.page === chemin);
  if (!r) return droitManquant(ctx, href) ? null : href;
  if (hasPermission(ctx, r.droit) && !droitManquant(ctx, href)) return href;
  return r.lecture ? lienOuvrable(ctx, r.lecture + href.slice(chemin.length)) : null;
}
