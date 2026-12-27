import { droitManquant } from "@/lib/auth/droits-des-pages";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { pathHidden, type ModuleView } from "@/lib/modules/packs";

/**
 * Bouton « + » du téléphone (audit UX du 19/12/2026, lot 3, C2) : les gestes de terrain les plus fréquents, à un geste de
 * n'importe quelle page. Chaque action n'apparaît qu'avec le droit de sa page (le même que son `requirePage`, vérifié par un
 * test) et seulement si son module est ouvert dans l'organisation. Aucune action nouvelle : des raccourcis vers les pages.
 */
export const QUICK_ACTIONS: readonly { href: string; label: string; icon: string; permission: Permission }[] = [
  { href: "/haccp/releves", label: "Relevé de température", icon: "Thermometer", permission: "haccp.record" },
  { href: "/haccp/receptions/nouvelle", label: "Réception de livraison", icon: "Truck", permission: "haccp.record" },
  { href: "/maintenance/panne", label: "Signaler une panne (photo)", icon: "Wrench", permission: "maintenance.report" },
  { href: "/rh/conges", label: "Absence d'un salarié", icon: "CalendarDays", permission: "team.manage" },
  { href: "/achats/catalogue", label: "Passer une commande", icon: "ShoppingCart", permission: "purchases.manage" },
];

export type QuickAction = { href: string; label: string; icon: string };
export function quickActionsFor(ctx: AccessContext, view: ModuleView | null): QuickAction[] {
  return QUICK_ACTIONS.filter(
    (a) => hasPermission(ctx, a.permission) && !droitManquant(ctx, a.href) && (!view || !pathHidden(a.href, view)),
  ).map(({ href, label, icon }) => ({ href, label, icon }));
}
