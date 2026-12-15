"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AltairMark } from "@/components/brand/logo";
import { Bell, Camera, Boxes, Briefcase, ShoppingCart, UtensilsCrossed, CalendarCheck, CalendarDays, CalendarRange, ClipboardCheck, ClipboardList, Contact, FileBarChart, Landmark, LayoutDashboard, LineChart, Menu, Network, Share2, ShieldCheck, Star, Store, Thermometer, Timer, Truck, UserRound, Users, Wrench, History, Image, Wallet, FileText, CalendarClock, type LucideIcon } from "lucide-react";

/** Libellé et icône de chaque onglet possible ; la liste affichée vient des droits et de la fonction (`navigationFor`, UX-004). */
const TAB_DEFS: Record<string, { label: string; icon: LucideIcon }> = {
  "/": { label: "Accueil", icon: LayoutDashboard },
  "/alertes": { label: "Alertes", icon: Bell },
  "/finance/resultat": { label: "Résultat", icon: LineChart },
  "/groupe": { label: "Groupe", icon: Network },
  "/rapports": { label: "Rapports", icon: FileBarChart },
  "/banque": { label: "Trésorerie", icon: Landmark },
  "/finance/mon-argent": { label: "Mon argent", icon: Wallet },
  "/finance/factures": { label: "Factures", icon: FileText },
  "/finance/a-payer": { label: "À payer", icon: CalendarClock },
  "/reservations": { label: "Résas", icon: CalendarCheck },
  "/service": { label: "Service", icon: ClipboardCheck },
  "/planning": { label: "Planning", icon: CalendarRange },
  "/equipe": { label: "Équipe", icon: Users },
  "/rh": { label: "RH", icon: Briefcase },
  "/pointeuse": { label: "Pointeuse", icon: Timer },
  "/haccp": { label: "HACCP", icon: ShieldCheck },
  "/haccp/releves": { label: "Relevés", icon: Thermometer },
  "/stocks": { label: "Stock", icon: Boxes },
  "/stocks/inventaires": { label: "Inventaire", icon: ClipboardList },
  "/achats/commandes": { label: "Commandes", icon: Truck },
  "/fournisseurs": { label: "Fournisseurs", icon: Store },
  "/moi": { label: "Planning", icon: CalendarDays },
  "/moi/pointer": { label: "Pointer", icon: Timer },
  "/moi/profil": { label: "Profil", icon: UserRound },
  "/reputation": { label: "Avis", icon: Star },
  "/reseaux-sociaux": { label: "Réseaux", icon: Share2 },
  "/instagram": { label: "Instagram", icon: Camera },
  "/clients": { label: "Clients", icon: Contact },
  "/maintenance/panne": { label: "Panne", icon: Wrench },
  "/pointeuse/borne": { label: "Pointer", icon: Timer },
  "/achats/accueil": { label: "Menu", icon: Boxes },
  "/achats/catalogue": { label: "Commandes", icon: ShoppingCart },
  "/achats/receptions": { label: "Réceptions", icon: Truck },
  "/menus": { label: "Recettes", icon: UtensilsCrossed },
  // Barres du bas des applications des stores (v0.365).
  "/pointeuse/semaine": { label: "Semaine", icon: CalendarRange },
  "/pointeuse/emargement": { label: "Émargement", icon: ClipboardCheck },
  "/haccp/historique": { label: "Historique", icon: History },
  "/haccp/suivi": { label: "Tâches", icon: ClipboardList },
  "/ma-carte": { label: "Ma carte", icon: UtensilsCrossed },
  "/affichage": { label: "Affiches", icon: Image },
};

/**
 * Module Achats autonome (v0.196, refait en v0.203 comme les captures du porteur) : dans ses pages, la barre du bas devient
 * Commandes · Réceptions · Menu (au centre, accueil du module) · Inventaires · Recettes.
 */
const PURCHASING_PREFIXES = ["/achats", "/fournisseurs", "/stocks", "/menus"];
export type PurchasingTabsOptions = { inventory: boolean; recipes?: boolean };
export function purchasingTabs(path: string, opts: PurchasingTabsOptions | null): string[] | null {
  if (!opts || !PURCHASING_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return ["/achats/catalogue", "/achats/receptions", "/achats/accueil", ...(opts.inventory ? ["/stocks/inventaires"] : []), ...(opts.recipes ? ["/menus"] : [])];
}

/**
 * Module RH & Planning (v0.431, audit R-01) : dans ses pages, la barre du bas devient Planning · Pointeuse · Équipe · RH,
 * au lieu des raccourcis de la fonction (qui montraient Inventaire et Commandes). Les applications des stores gardent la leur.
 */
const RH_PREFIXES = ["/planning", "/pointeuse", "/equipe", "/rh"];
export type RhTabsOptions = { clock: boolean };
export function rhTabs(path: string, opts: RhTabsOptions | null): string[] | null {
  if (!opts || !RH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return ["/planning", ...(opts.clock ? ["/pointeuse"] : []), "/equipe", "/rh"];
}

/**
 * Module Finance (v0.460, audit Finance F-11) : dans ses pages, la barre du bas devient Mon argent · Factures · À payer ·
 * Trésorerie, au lieu des raccourcis Pilotage (Accueil, Alertes, Résultat, Groupe, Rapports).
 */
const FINANCE_PREFIXES = ["/finance", "/banque"];
export type FinanceTabsOptions = { bank: boolean };
export function financeTabs(path: string, opts: FinanceTabsOptions | null): string[] | null {
  if (!opts || !FINANCE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return ["/finance/mon-argent", "/finance/factures", "/finance/a-payer", ...(opts.bank ? ["/banque"] : [])];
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
  if (href === "/pointeuse" && hrefs.includes("/pointeuse/semaine")) return { label: "Aujourd'hui" };
  if (href === "/haccp" && hrefs.includes("/haccp/historique")) return { label: "Accueil" };
  return { label: base };
}

export function TabBar({ tabs: baseTabs, purchasing = null, rh = null, finance = null }: { tabs: readonly string[]; purchasing?: PurchasingTabsOptions | null; rh?: RhTabsOptions | null; finance?: FinanceTabsOptions | null }) {
  const path = usePathname();
  const moduleHrefs = purchasingTabs(path, purchasing);
  if (moduleHrefs) return <ModuleTabBar hrefs={moduleHrefs} path={path} />;
  const hrefs = rhTabs(path, rh) ?? financeTabs(path, finance) ?? baseTabs;
  const current = activeTab(path, hrefs);
  const tabs = hrefs.filter((h) => TAB_DEFS[h]).map((href) => ({ href, ...TAB_DEFS[href]!, ...tabLabel(href, hrefs), match: () => href === current }));
  const item = "flex flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold touch-manipulation";
  return (
    <nav aria-label="Raccourcis" className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden">
      {tabs.map((t) => {
        const active = t.match();
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={`${item} relative ${active ? "text-accent" : "text-muted"}`}>
            <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-accent-soft" : ""}`}><t.icon className="h-5 w-5" aria-hidden /></span>{t.label}
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}><span className="grid h-7 w-12 place-items-center"><Menu className="h-5 w-5" aria-hidden /></span>Menu</label>
    </nav>
  );
}

const MODULE_LABELS: Record<string, string> = { "/achats/catalogue": "Commande", "/achats/receptions": "Réception", "/stocks/inventaires": "Inventaire" };

/** Barre flottante arrondie du module Achats : l'onglet actif sur fond clair, « Menu » au centre avec le logo. */
function ModuleTabBar({ hrefs, path }: { hrefs: string[]; path: string }) {
  const current = activeTab(path, hrefs) ?? (path.startsWith("/achats/commandes") ? "/achats/catalogue" : path.startsWith("/fournisseurs") || path.startsWith("/achats") ? "/achats/accueil" : null);
  // Libellés courts (audit ACHATS-002) : entiers sur un téléphone de 320 px, sans « Récepti… ».
  const label = (h: string) => MODULE_LABELS[h] ?? TAB_DEFS[h]!.label;
  return (
    <nav aria-label="Module Achats" data-module-tabbar className="print:hidden fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-30 mx-auto flex h-[4.5rem] max-w-2xl items-stretch gap-0.5 rounded-[32px] border border-border bg-surface/95 p-1 max-[359px]:inset-x-1 max-[359px]:gap-0 max-[359px]:p-0.5 shadow-float sm:inset-x-3 sm:gap-1 sm:p-1.5 backdrop-blur-xl lg:hidden">
      {hrefs.map((href) => {
        const active = href === current;
        const Icon = TAB_DEFS[href]!.icon;
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined}
            className={`flex min-w-0 flex-1 max-[359px]:flex-auto flex-col items-center justify-center gap-1 rounded-[26px] text-xs font-semibold tracking-tighter max-[359px]:tracking-[-0.06em] sm:text-meta sm:tracking-tight touch-manipulation transition-colors ${active ? "bg-accent-soft text-accent" : "text-muted"}`}>
            {href === "/achats/accueil" ? <AltairMark className="h-7 w-7 shrink-0" title="" /> : <Icon className="h-6 w-6 shrink-0" aria-hidden />}
            <span className="max-w-full truncate sm:px-0.5">{label(href)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
