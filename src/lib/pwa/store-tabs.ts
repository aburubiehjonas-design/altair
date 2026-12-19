import type { Permission } from "@/lib/auth/permissions";

/**
 * Onglets du bas par application des stores (v0.365), dans l'ordre, au plus 4 (plus « Menu »). Chaque onglet n'apparaît
 * qu'avec le droit de sa page. COMMANDE garde sa barre Achats. null : rien de propre à l'application.
 */
export const STORE_TABS: Record<string, { href: string; permission: Permission; employee?: boolean }[]> = {
  pointeuse: [
    { href: "/pointeuse", permission: "clock.view" },
    { href: "/pointeuse/semaine", permission: "team.view" },
    { href: "/pointeuse/emargement", permission: "clock.manage" },
    { href: "/moi/pointer", permission: "self.view", employee: true },
    { href: "/pointeuse/borne", permission: "clock.kiosk" },
  ],
  haccp: [
    { href: "/haccp", permission: "haccp.view" },
    { href: "/haccp/releves", permission: "haccp.record" },
    { href: "/haccp/historique", permission: "haccp.view" },
    { href: "/haccp/suivi", permission: "haccp.view" },
  ],
  planning: [
    { href: "/planning", permission: "team.view" },
    { href: "/equipe", permission: "team.view" },
    { href: "/moi", permission: "self.view", employee: true },
  ],
  // MARKETING (v0.634, audit Marketing lot 1) : Aujourd'hui d'abord, puis Avis, Instagram et Fichiers.
  marketing: [
    { href: "/marketing-aujourdhui", permission: "marketing.view" },
    { href: "/reputation", permission: "reviews.view" },
    { href: "/instagram", permission: "marketing.view" },
    { href: "/mes-fichiers", permission: "marketing.view" },
  ],
};
export function storeAppTabs(code: string, can: (p: Permission) => boolean, hasEmployee: boolean): string[] | null {
  const defs = STORE_TABS[code];
  if (!defs) return null;
  const tabs = defs
    .filter((t) => can(t.permission) && (!t.employee || hasEmployee))
    .map((t) => t.href)
    .slice(0, 4);
  return tabs.length ? tabs : null;
}
