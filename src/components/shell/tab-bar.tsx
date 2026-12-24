"use client";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import type { QuickAction } from "@/lib/shell/quick-actions";
import { AltairMark } from "@/components/brand/logo";
import { categoryOfPath, type NavCategory } from "@/lib/shell/categories";
import { NavIcon } from "./sidebar";
import {
  Sparkles,
  Bell,
  Camera,
  Boxes,
  Briefcase,
  ShoppingCart,
  UtensilsCrossed,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  Contact,
  Landmark,
  LayoutDashboard,
  LineChart,
  Menu,
  Plus,
  Share2,
  ShieldCheck,
  Star,
  Store,
  Thermometer,
  Timer,
  Truck,
  UserRound,
  Users,
  Wrench,
  History,
  FolderOpen,
  Wallet,
  FileText,
  CalendarClock,
  type LucideIcon,
} from "lucide-react";

/** Libellé et icône de chaque onglet possible ; la liste affichée vient des droits et de la fonction (`navigationFor`, UX-004). */
const TAB_DEFS: Record<string, { label: string; icon: LucideIcon }> = {
  "/": { label: "Accueil", icon: LayoutDashboard },
  "/finance/resultat": { label: "Résultat", icon: LineChart },
  "/banque": { label: "Trésorerie", icon: Landmark },
  "/finance/mon-argent": { label: "Mon argent", icon: Wallet },
  "/finance/factures": { label: "Factures", icon: FileText },
  "/finance/a-payer": { label: "À payer", icon: CalendarClock },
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
  "/achats/accueil": { label: "Achats", icon: Boxes },
  "/achats/catalogue": { label: "Commandes", icon: ShoppingCart },
  "/achats/receptions": { label: "Réceptions", icon: Truck },
  "/menus": { label: "Fiches", icon: UtensilsCrossed },
  // Barres du bas des applications des stores (v0.365).
  "/pointeuse/semaine": { label: "Semaine", icon: CalendarRange },
  "/pointeuse/emargement": { label: "Émargement", icon: ClipboardCheck },
  "/haccp/historique": { label: "Historique", icon: History },
  "/haccp/receptions": { label: "Livraisons", icon: Truck },
  "/haccp/nettoyage": { label: "Nettoyage", icon: Sparkles },
  "/haccp/suivi": { label: "Tâches", icon: ClipboardList },
  "/mes-fichiers": { label: "Fichiers", icon: FolderOpen },
  "/marketing-aujourdhui": { label: "Aujourd'hui", icon: LayoutDashboard },
  // Barre Réglages (audit Réglages RG-04, 16/12/2026).
  "/administration": { label: "Restaurants", icon: Store },
  "/administration/membres": { label: "Accès", icon: Users },
  "/administration/journal": { label: "Journal", icon: History },
  "/profil": { label: "Mon compte", icon: UserRound },
  "/notifications/preferences": { label: "Notifications", icon: Bell },
};

/**
 * Module Achats autonome (v0.196, refait en v0.203 comme les captures du porteur) : dans ses pages, la barre du bas devient
 * Commandes · Réceptions · Menu (au centre, accueil du module) · Inventaires · Fiches (techniques).
 */
const PURCHASING_PREFIXES = ["/achats", "/fournisseurs", "/stocks", "/menus"];
/** `tablet` : appareil appairé, sans menu « Plus » (toutes les pages restent dans la barre). */
export type PurchasingTabsOptions = { inventory: boolean; recipes?: boolean; tablet?: boolean };
export function purchasingTabs(path: string, opts: PurchasingTabsOptions | null): string[] | null {
  if (!opts || !PURCHASING_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  // AP2-16 (audit applis v0.705, v0.741) : sur téléphone, cinq cases au plus avec « Plus » (six étaient trop serrées) ;
  // les fiches techniques passent alors dans « Plus » (menu Achats). La tablette appairée, sans menu, les garde en bas.
  const recipes = opts.recipes && (opts.tablet || !opts.inventory);
  return [
    // Sans droit sur le stock (rôle « Finance »), « Commander » serait refusé : la liste des commandes à la place (C08-081).
    opts.inventory ? "/achats/catalogue" : "/achats/commandes",
    "/achats/receptions",
    "/achats/accueil",
    ...(opts.inventory ? ["/stocks/inventaires"] : []),
    ...(recipes ? ["/menus"] : []),
  ];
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

/**
 * HACCP et Marketing (UX-02, audit UX v0.462) : une barre par module, comme RH, Achats et Finance, au lieu des raccourcis
 * de la fonction. HACCP : les gestes de terrain (Aujourd'hui, Relevés, Livraisons, Nettoyage) ; Marketing : les 4 premières
 * pages de sa catégorie (droits et modules cochés déjà appliqués). Toujours « Plus » à droite, qui ouvre le menu.
 * Une fonction de terrain dont la barre contient déjà HACCP (cuisine : HACCP, Relevés, Service, Panne, Pointer) la garde.
 */
/**
 * La barre HACCP remplace les raccourcis de la fonction, sauf ceux de la borne de cuisine (qui commencent déjà par HACCP).
 * Avant la v0.539, elle disparaissait dès que les raccourcis contenaient « HACCP » quelque part : la direction gardait
 * Accueil · Résultat · Inventaire · Commandes dans HACCP (audit du 17/12/2026, UI-01).
 */
export function haccpBarApplies(baseTabs: readonly string[]): boolean {
  return baseTabs[0] !== "/haccp";
}

export function haccpTabs(path: string, record: boolean): string[] | null {
  if (path !== "/haccp" && !path.startsWith("/haccp/")) return null;
  return ["/haccp", ...(record ? ["/haccp/releves"] : []), "/haccp/receptions", "/haccp/nettoyage"];
}

/**
 * Réglages (audit Réglages RG-04, 16/12/2026) : dans Administration, Mon compte et les préférences de notification, la barre
 * du bas devient Administration · Journal · Mon compte · Notifications, au lieu des raccourcis de la fonction (Résultat, Inventaire…).
 */
const REGLAGES_PREFIXES = ["/administration", "/profil", "/notifications/preferences"];
export type ReglagesTabsOptions = { admin: boolean; members?: boolean; journal: boolean };
/** Lot 2 (RG-09) : Restaurants · Accès · Mon compte · Alertes ; le Journal prend la place d'Accès pour qui ne gère pas les membres. */
export function reglagesTabs(path: string, opts: ReglagesTabsOptions | null): string[] | null {
  if (!opts || !REGLAGES_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  const second =
    opts.admin && opts.members ? ["/administration/membres"] : opts.journal ? ["/administration/journal"] : [];
  return [...(opts.admin ? ["/administration"] : []), ...second, "/profil", "/notifications/preferences"];
}

/** Pages de Réglages qui ne sont pas « Restaurants » : l'onglet Restaurants ne s'y allume pas (lot 3 Réglages). */
const NOT_RESTAURANTS = [
  "/administration/journal",
  "/administration/modules",
  "/administration/membres",
  "/administration/donnees",
  "/administration/fermer",
];

/** Onglet actif : le plus long chemin d'onglet qui contient la page (« / » et « /moi » seulement exacts). */
export function activeTab(path: string, tabs: readonly string[]): string | null {
  const hits = tabs.filter(
    (h) =>
      path === h ||
      (h !== "/" &&
        h !== "/moi" &&
        path.startsWith(`${h}/`) &&
        !(h === "/administration" && NOT_RESTAURANTS.some((p) => path === p || path.startsWith(`${p}/`)))),
  );
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Deux onglets ne portent jamais le même nom : avec le planning de l'équipe, celui du salarié devient « Mon planning ». */
export function tabLabel(href: string, hrefs: readonly string[]): { label: string } {
  const base = TAB_DEFS[href]?.label ?? href;
  if (href === "/moi" && hrefs.includes("/planning")) return { label: "Mon planning" };
  if (href === "/pointeuse/borne" && hrefs.includes("/moi/pointer")) return { label: "Borne" };
  if (href === "/pointeuse" && hrefs.includes("/pointeuse/semaine")) return { label: "Aujourd'hui" };
  if (href === "/haccp" && hrefs.includes("/haccp/historique")) return { label: "Accueil" };
  if (href === "/haccp" && hrefs.includes("/haccp/nettoyage")) return { label: "Aujourd'hui" };
  return { label: base };
}

/**
 * Une seule barre au téléphone (audit UX du 19/12/2026, lot 2, B1) : dans l'application web, un compte qui a un accueil voit
 * partout la même barre, Accueil puis ses modules (trois au plus, celui de la page en cours toujours présent) puis « Plus ».
 * Les pages d'un module se choisissent en haut (« Page ▾ », SubNav). Les applications des stores, les tablettes liées et les
 * comptes de terrain (cuisine, salarié) gardent leur barre, qui ne change déjà pas d'un écran à l'autre.
 */
const NOT_MODULES = new Set(["espace", "pilotage", "reglages"]);
const LAST_MODULE_KEY = "altair:dernier-module";
const MODULE_SHORT: Record<string, string> = {
  rh: "Planning",
  clients: "Salle",
  marketing: "Marketing",
  administratif: "Papiers",
};
export type ModuleBarTab = { href: string; label: string; iconName: string; code: string };
/**
 * `last` (audit design D-14, v0.751) : module ouvert en dernier. Sur une page hors module (Réglages, Notifications, Accueil),
 * la dernière case garde ce module au lieu de revenir au module par défaut : la barre ne change plus sous le doigt.
 */
export function moduleBar(
  path: string,
  categories: readonly NavCategory[],
  home: string,
  max = 3,
  last: string | null = null,
): ModuleBarTab[] {
  const mods = categories.filter((c) => !NOT_MODULES.has(c.code));
  const own = categoryOfPath(path, categories);
  const cur = own && !NOT_MODULES.has(own) ? own : last;
  const shown = mods.slice(0, max);
  const extra = mods.find((c) => c.code === cur);
  if (extra && !shown.includes(extra)) shown[shown.length - 1] = extra;
  return [
    { href: home, label: "Accueil", iconName: "LayoutDashboard", code: "accueil" },
    ...shown.map((c) => ({ href: c.href, label: MODULE_SHORT[c.code] ?? c.label, iconName: c.icon, code: c.code })),
  ];
}
/** Onglet allumé de la barre unique : le module de la page, sinon Accueil sur la page d'accueil et le pilotage. */
export function moduleBarActive(path: string, categories: readonly NavCategory[], tabs: readonly ModuleBarTab[]) {
  const cur = categoryOfPath(path, categories);
  const hit = tabs.find((t) => t.code === cur);
  if (hit) return hit.code;
  return path === tabs[0]?.href || cur === "pilotage" ? "accueil" : null;
}

export function TabBar({
  tabs: baseTabs,
  purchasing = null,
  rh = null,
  finance = null,
  reglages = null,
  haccpRecord = null,
  categories = [],
  home = null,
  actions = [],
}: {
  tabs: readonly string[];
  purchasing?: PurchasingTabsOptions | null;
  rh?: RhTabsOptions | null;
  finance?: FinanceTabsOptions | null;
  reglages?: ReglagesTabsOptions | null;
  haccpRecord?: boolean | null;
  categories?: readonly NavCategory[];
  /** Accueil du compte : barre unique Accueil + modules (B1) ; null : barre de la fonction ou de l'application. */
  home?: string | null;
  /** Bouton « + » (C2) : raccourcis de terrain permis à ce compte (`quickActionsFor`). */
  actions?: readonly QuickAction[];
}) {
  const path = usePathname();
  if (home !== null) return <UnifiedTabBar path={path} categories={categories} home={home} actions={actions} />;
  const moduleHrefs = purchasingTabs(path, purchasing);
  if (moduleHrefs) return <ModuleTabBar hrefs={moduleHrefs} path={path} more={!purchasing?.tablet} />;
  const cat = categoryOfPath(path, categories);
  const marketing =
    cat === "marketing" ? (categories.find((c) => c.code === "marketing")?.entries.slice(0, 4) ?? null) : null;
  const hrefs =
    rhTabs(path, rh) ??
    financeTabs(path, finance) ??
    reglagesTabs(path, reglages) ??
    (haccpRecord !== null && cat === "haccp" && haccpBarApplies(baseTabs) ? haccpTabs(path, haccpRecord) : null) ??
    (marketing?.length ? marketing.map((e) => e.href) : null) ??
    baseTabs;
  const current = activeTab(path, hrefs);
  type Tab = { href: string; label: string; icon: LucideIcon | null; iconName: string | null; match: () => boolean };
  const tabs = hrefs.flatMap((href): Tab[] => {
    const m = marketing?.find((e) => e.href === href);
    if (m)
      return [
        {
          href,
          label: SHORT_LABELS[m.label] ?? (m.label.length > 12 ? m.label.split(" ")[0]! : m.label),
          iconName: m.icon,
          icon: null,
          match: () => href === current,
        },
      ];
    const d = TAB_DEFS[href];
    return d
      ? [{ href, icon: d.icon, iconName: null, label: tabLabel(href, hrefs).label, match: () => href === current }]
      : [];
  });
  const item =
    // R3-01 (tour 3, v0.776) : libellés des onglets à taille fixe, comme les barres d'onglets d'iOS : avec un grand texte
    // réglé sur le téléphone, « Historique » était coupé (la page, elle, suit la taille du texte).
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-tab font-semibold touch-manipulation";
  return (
    <nav
      aria-label="Raccourcis"
      className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden"
    >
      {tabs.map((t) => {
        const active = t.match();
        return (
          <Link
            prefetch={false}
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`${item} relative ${active ? "text-accent" : "text-muted"}`}
          >
            <span
              className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-accent-soft" : ""}`}
            >
              {t.icon ? (
                <t.icon className="h-5 w-5" aria-hidden />
              ) : (
                <NavIcon name={t.iconName ?? ""} className="h-5 w-5" />
              )}
            </span>
            <span className="max-w-full truncate px-0.5 max-[359px]:px-0 max-[359px]:tracking-tighter">{t.label}</span>
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}>
        <span className="grid h-7 w-12 place-items-center">
          <Menu className="h-5 w-5" aria-hidden />
        </span>
        Plus
      </label>
    </nav>
  );
}

function UnifiedTabBar({
  path,
  categories,
  home,
  actions,
}: {
  path: string;
  categories: readonly NavCategory[];
  home: string;
  actions: readonly QuickAction[];
}) {
  // Avec le bouton « + », deux modules au plus (le module de la page reste toujours visible) : 6 cases tiennent à 320 px.
  const pageModule = categoryOfPath(path, categories);
  const last = useStored(LAST_MODULE_KEY);
  useEffect(() => {
    if (pageModule && !NOT_MODULES.has(pageModule) && readStored(LAST_MODULE_KEY) !== pageModule)
      writeStored(LAST_MODULE_KEY, pageModule);
  }, [pageModule]);
  const tabs = moduleBar(path, categories, home, actions.length ? 2 : 3, last);
  const active = moduleBarActive(path, categories, tabs);
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenAt(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const item =
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-tab font-semibold touch-manipulation";
  const link = (t: ModuleBarTab) => {
    const on = t.code === active;
    return (
      <Link
        prefetch={false}
        key={t.code}
        href={t.href}
        aria-current={on ? "page" : undefined}
        className={`${item} relative ${on ? "text-accent" : "text-muted"}`}
      >
        <span
          className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${on ? "bg-accent-soft" : ""}`}
        >
          <NavIcon name={t.iconName} className="h-5 w-5" />
        </span>
        <span className="max-w-full truncate px-0.5 max-[359px]:px-0 max-[359px]:tracking-tighter">{t.label}</span>
      </Link>
    );
  };
  const half = Math.ceil(tabs.length / 2);
  return (
    <>
      {open && (
        <div className="print:hidden fixed inset-0 z-40 lg:hidden" data-quick-sheet>
          <button
            type="button"
            aria-label="Fermer"
            className="absolute inset-0 bg-fg/30"
            onClick={() => setOpenAt(null)}
          />
          <div
            role="dialog"
            aria-label="Actions rapides"
            className="absolute inset-x-0 bottom-0 rounded-t-sheet border-t border-border bg-surface px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 shadow-pop"
          >
            <DialogKeyboard escape={false} />
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <p className="mb-2 text-meta font-semibold text-muted">Ajouter</p>
            <ul className="divide-y divide-border">
              {actions.map((a) => (
                <li key={a.href}>
                  <Link
                    prefetch={false}
                    href={a.href}
                    onClick={() => setOpenAt(null)}
                    className="flex min-h-12 items-center gap-3 py-2 text-body font-medium text-fg"
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-accent">
                      <NavIcon name={a.icon} className="h-5 w-5" />
                    </span>
                    {a.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <nav
        aria-label="Raccourcis"
        data-unified-tabbar
        className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden"
      >
        {tabs.slice(0, half).map(link)}
        {actions.length > 0 && (
          <span className={item}>
            <button
              type="button"
              aria-label="Actions rapides"
              aria-expanded={open}
              data-quick-add
              onClick={() => setOpenAt(open ? null : path)}
              className="grid h-11 w-11 place-items-center rounded-full bg-accent text-white shadow-pop touch-manipulation"
            >
              <Plus className="h-6 w-6" aria-hidden />
            </button>
          </span>
        )}
        {tabs.slice(half).map(link)}
        <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`} data-module-more>
          <span className="grid h-7 w-12 place-items-center">
            <Menu className="h-5 w-5" aria-hidden />
          </span>
          Plus
        </label>
      </nav>
    </>
  );
}

/** Libellés courts de la barre Marketing (UX-02) : un mot lisible sous l'icône, même à 360 px. */
const SHORT_LABELS: Record<string, string> = { "Réservations Google": "Résas", Réservations: "Résas" };

const MODULE_LABELS: Record<string, string> = {
  "/achats/catalogue": "Commande",
  "/achats/receptions": "Réception",
  "/stocks/inventaires": "Inventaire",
};

/** Barre du module Achats, collée tout en bas de l'écran (sans vide sous elle, zone de sécurité de l'iPhone comprise, v0.680) : l'onglet actif sur fond clair, « Achats » au centre avec le logo, « Plus » à droite (UX-02). */
function ModuleTabBar({ hrefs, path, more }: { hrefs: string[]; path: string; more: boolean }) {
  const current =
    activeTab(path, hrefs) ??
    (path.startsWith("/achats/commandes") && hrefs.includes("/achats/catalogue")
      ? "/achats/catalogue"
      : path.startsWith("/fournisseurs") || path.startsWith("/achats")
        ? "/achats/accueil"
        : null);
  // Libellés courts (audit ACHATS-002) : entiers sur un téléphone de 320 px, sans « Récepti… ».
  const label = (h: string) => MODULE_LABELS[h] ?? TAB_DEFS[h]!.label;
  return (
    <nav
      aria-label="Module Achats"
      data-module-tabbar
      className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] items-stretch gap-0.5 border-t border-border bg-surface px-1 pb-[calc(env(safe-area-inset-bottom)+0.25rem)] pt-1 max-[359px]:gap-0 max-[359px]:px-0.5 sm:gap-1 sm:px-3 lg:hidden"
    >
      {hrefs.map((href) => {
        const active = href === current;
        const Icon = TAB_DEFS[href]!.icon;
        return (
          <Link
            prefetch={false}
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex min-w-0 flex-auto flex-col items-center justify-center gap-1 rounded-xl couche:flex-row couche:gap-2 text-tab font-semibold tracking-tighter max-[359px]:tracking-[-0.06em] sm:text-meta sm:tracking-tight touch-manipulation transition-colors ${active ? "bg-accent-soft text-accent" : "text-muted"}`}
          >
            {href === "/achats/accueil" ? (
              <AltairMark className="h-7 w-7 shrink-0" title="" />
            ) : (
              <Icon className="h-6 w-6 shrink-0" aria-hidden />
            )}
            <span className="max-w-full truncate sm:px-0.5">{label(href)}</span>
          </Link>
        );
      })}
      {more && (
        <label
          htmlFor="nav-toggle"
          className="flex min-w-0 flex-auto cursor-pointer flex-col items-center justify-center gap-1 rounded-xl couche:flex-row couche:gap-2 text-tab font-semibold tracking-tighter text-muted sm:text-meta touch-manipulation"
          data-module-more
        >
          <Menu className="h-6 w-6 shrink-0" aria-hidden />
          <span className="max-w-full truncate sm:px-0.5">Plus</span>
        </label>
      )}
    </nav>
  );
}
