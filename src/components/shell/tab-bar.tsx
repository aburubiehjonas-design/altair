"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Boxes, Home, ShoppingCart, CalendarCheck, CalendarDays, CalendarRange, ClipboardCheck, ClipboardList, Contact, FileBarChart, Landmark, LayoutDashboard, LineChart, Menu, MessageSquare, Network, Share2, ShieldCheck, Star, Store, Thermometer, Timer, Truck, UserRound, Users, Wrench, type LucideIcon } from "lucide-react";

/** Libellé et icône de chaque onglet possible ; la liste affichée vient des droits et de la fonction (`navigationFor`, UX-004). */
const TAB_DEFS: Record<string, { label: string; icon: LucideIcon }> = {
  "/": { label: "Accueil", icon: LayoutDashboard },
  "/alertes": { label: "Alertes", icon: Bell },
  "/finance/resultat": { label: "Résultat", icon: LineChart },
  "/groupe": { label: "Groupe", icon: Network },
  "/rapports": { label: "Rapports", icon: FileBarChart },
  "/banque": { label: "Banque", icon: Landmark },
  "/reservations": { label: "Résas", icon: CalendarCheck },
  "/service": { label: "Service", icon: ClipboardCheck },
  "/planning": { label: "Planning", icon: CalendarRange },
  "/equipe": { label: "Équipe", icon: Users },
  "/pointeuse": { label: "Pointeuse", icon: Timer },
  "/haccp": { label: "HACCP", icon: ShieldCheck },
  "/haccp/releves": { label: "Relevés", icon: Thermometer },
  "/stocks": { label: "Stock", icon: Boxes },
  "/stocks/inventaires": { label: "Inventaire", icon: ClipboardList },
  "/achats/commandes": { label: "Commandes", icon: Truck },
  "/fournisseurs": { label: "Fournisseurs", icon: Store },
  "/messages": { label: "Messages", icon: MessageSquare },
  "/moi": { label: "Planning", icon: CalendarDays },
  "/moi/pointer": { label: "Pointer", icon: Timer },
  "/moi/profil": { label: "Profil", icon: UserRound },
  "/reputation": { label: "Avis", icon: Star },
  "/reseaux-sociaux": { label: "Réseaux", icon: Share2 },
  "/clients": { label: "Clients", icon: Contact },
  "/maintenance/panne": { label: "Panne", icon: Wrench },
  "/pointeuse/borne": { label: "Pointer", icon: Timer },
  "/achats/accueil": { label: "Accueil", icon: Home },
  "/achats/catalogue": { label: "Commander", icon: ShoppingCart },
  "/achats/receptions": { label: "Réceptions", icon: Truck },
};

/** Module Achats autonome (v0.195) : dans ses pages, les onglets du bas deviennent ceux du module, comme sur la tablette HACCP. */
const PURCHASING_PREFIXES = ["/achats", "/fournisseurs", "/stocks"];
export function purchasingTabs(path: string, opts: { inventory: boolean } | null): string[] | null {
  if (!opts || !PURCHASING_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return ["/achats/accueil", "/achats/catalogue", "/achats/receptions", ...(opts.inventory ? ["/stocks/inventaires"] : []), "/fournisseurs"];
}

/** Onglet actif : le plus long chemin d'onglet qui contient la page (« / » et « /moi » seulement exacts). */
export function activeTab(path: string, tabs: readonly string[]): string | null {
  const hits = tabs.filter((h) => path === h || (h !== "/" && h !== "/moi" && path.startsWith(`${h}/`)));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Deux onglets ne portent jamais le même nom : avec le planning de l'équipe, celui du salarié devient « Mon planning ». */
export function tabLabel(href: string, hrefs: readonly string[]): { label: string } {
  const base = TAB_DEFS[href]?.label ?? href;
  if (href === "/moi" && hrefs.includes("/planning")) return { label: "Mon planning" };
  if (href === "/pointeuse/borne" && hrefs.includes("/moi/pointer")) return { label: "Borne" };
  return { label: base };
}

export function TabBar({ tabs: baseTabs, unread = 0, purchasing = null }: { tabs: readonly string[]; unread?: number; purchasing?: { inventory: boolean } | null }) {
  const path = usePathname();
  const hrefs = purchasingTabs(path, purchasing) ?? baseTabs;
  const current = activeTab(path, hrefs);
  const tabs = hrefs.filter((h) => TAB_DEFS[h]).map((href) => ({ href, ...TAB_DEFS[href]!, ...tabLabel(href, hrefs), match: () => href === current }));
  const item = "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold touch-manipulation";
  return (
    <nav aria-label="Raccourcis" className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden">
      {tabs.map((t) => {
        const active = t.match();
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={`${item} relative ${active ? "text-accent" : "text-muted"}`}>
            <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-accent-soft" : ""}`}><t.icon className="h-5 w-5" aria-hidden /></span>{t.label}
            {t.href === "/messages" && unread > 0 && <span className="absolute right-[calc(50%-1.25rem)] top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white" aria-label={`${unread} non lu(s)`}>{unread}</span>}
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}><span className="grid h-7 w-12 place-items-center"><Menu className="h-5 w-5" aria-hidden /></span>Menu</label>
    </nav>
  );
}
