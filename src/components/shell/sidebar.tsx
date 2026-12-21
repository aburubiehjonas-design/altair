import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  Circle,
  type LucideIcon,
  Bell,
  BookOpen,
  Camera,
  ThumbsUp,
  Boxes,
  Briefcase,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChefHat,
  ClipboardCheck,
  Contact,
  FileBarChart,
  FileMinus,
  FileSignature,
  FileText,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  ListChecks,
  Mail,
  Megaphone,
  Network,
  PackageSearch,
  Percent,
  Palette,
  Plug,
  Printer,
  Receipt,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Smartphone,
  Store,
  Target,
  Thermometer,
  Timer,
  History,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Image,
  TrendingUp,
  Truck,
  UserRound,
  Users,
  Wallet,
  Workflow,
  Wrench,
} from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import { activeEntry, categoryOfPath, type CategoryTone, type NavCategory } from "@/lib/shell/categories";
import { NavCollapse } from "./nav-collapse";
import { SubPagesList, useSubPageLevels } from "./sub-pages";
import { SidebarRecentPages } from "./recent-pages";
import { pluriel } from "@/lib/format/pluriel";

export const NAV_ICONS: Record<string, LucideIcon> = {
  Bell,
  BookOpen,
  Camera,
  ThumbsUp,
  Boxes,
  Briefcase,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChefHat,
  ClipboardCheck,
  Contact,
  FileBarChart,
  FileMinus,
  FileSignature,
  FileText,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  ListChecks,
  Mail,
  Megaphone,
  Network,
  PackageSearch,
  Percent,
  Palette,
  Plug,
  Printer,
  Receipt,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Smartphone,
  Store,
  Target,
  Thermometer,
  Timer,
  History,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Image,
  TrendingUp,
  Truck,
  UserRound,
  Users,
  Wallet,
  Workflow,
  Wrench,
};

export function NavIcon({ name, className = "h-4 w-4" }: { name: string; className?: string }) {
  const C = NAV_ICONS[name] ?? Circle;
  return <C className={`${className} shrink-0`} aria-hidden />;
}

/** Variables de couleur d'une catégorie (jetons `--mod-*`) : `text-[var(--tone)]`, `bg-[var(--tone-soft)]`. */
export const toneStyle = (code: CategoryTone) =>
  ({ "--tone": `var(--mod-${code})`, "--tone-soft": `var(--mod-${code}-soft)` }) as CSSProperties;

/** Ligne du menu (outils sous le logo et pages de la catégorie) : même dessin partout. */
export const navRow = (active: boolean) =>
  `nav-item group relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1 text-sm ${active ? "bg-surface font-semibold text-fg ring-1 ring-border" : "font-medium text-fg/75 hover:bg-surface/70 hover:text-fg"}`;
/** Pastille du pictogramme : teinte de la catégorie. */
/** Pictogramme du menu (refonte du 20/12/2026) : 16 px dans la teinte de la catégorie, sans pastille de fond. */
export const iconTile = "grid h-5 w-5 shrink-0 place-items-center text-[var(--tone)]";
const pill = "nav-extra grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-white";

/**
 * Colonne de gauche (design v4) : le logo, juste dessous les outils (organisation, recherche, idée, notifications,
 * nouveautés, démonstration…), puis les pages de la catégorie active (téléphone : toutes les catégories, dans le tiroir),
 * enfin le compte. `categories` vient de `categoriesFor` (droits réels, offres et interrupteurs déjà appliqués).
 * `drafts` : brouillons d'automatisation à valider (K-144) ; l'entrée « Automatisations » mène alors aux brouillons, avec une pastille.
 */
export function Sidebar({
  activePath,
  categories,
  tools,
  account,
  drafts = 0,
}: {
  activePath: string;
  categories: readonly NavCategory[];
  tools?: ReactNode;
  account?: ReactNode;
  drafts?: number;
}) {
  const current = activeEntry(activePath, categories);
  // Accueil (UX-04, audit UX v0.462) : aucune catégorie de module n'est « active » ; la colonne liste les modules.
  const home = activePath === "/";
  // Audit total v0.700 AX-05 (v0.702) : une page hors module (Notifications, Recherche, Tablettes…) ne colle plus le menu
  // du premier module (HACCP) : la colonne liste les modules, comme sur l'accueil.
  const activeCat = home
    ? null
    : (categoryOfPath(activePath, categories) ?? (categories.length === 1 ? categories[0]!.code : null));
  const neutral = activeCat === null;
  // Sous-pages ouvertes sous l'entrée active : c'est la sous-page qui porte « page courante ».
  const dynamicSub = useSubPageLevels().some((l) => l.items.length > 1);
  return (
    <nav
      aria-label="Navigation principale"
      className="flex h-full flex-col bg-bg pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
    >
      <div className="flex h-16 shrink-0 items-center px-4 lg:h-[60px]">
        <Link href="/" className="nav-item flex min-w-0 items-center rounded-lg" title="ALTAIR — accueil">
          <AltairWordmark />
        </Link>
      </div>
      {tools && <div className="nav-tools space-y-0.5 px-3 pb-3">{tools}</div>}
      <div className="mx-4 border-t border-border" />
      <div className="nav-scroll flex-1 overflow-y-auto px-3 pb-6 pt-3">
        <Link href="/" aria-current={home ? "page" : undefined} className={`${navRow(home)} mb-3`} data-nav-home>
          <span className={`${iconTile} text-fg`}>
            <NavIcon name="LayoutDashboard" />
          </span>
          <span className="nav-label flex-1 truncate">Accueil</span>
        </Link>
        {neutral && categories.length > 1 && (
          <div className="hidden lg:block">
            <SidebarRecentPages
              fallback={
                <div className="nav-group mb-4" data-nav-modules>
                  <p className="nav-group-title px-2 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                    Mes modules
                  </p>
                  <ul className="space-y-0.5">
                    {categories.map((c) => (
                      <li key={c.code} style={toneStyle(c.code)}>
                        <Link href={c.href} title={c.label} className={navRow(false)}>
                          <span className={iconTile}>
                            <NavIcon name={c.icon} />
                          </span>
                          <span className="nav-label flex-1 truncate">{c.label}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              }
            />
          </div>
        )}
        {categories.map((c) => (
          <div
            key={c.code}
            data-nav-category={c.code}
            style={toneStyle(c.code)}
            className={`nav-group mb-4 ${c.code === activeCat ? "" : "lg:hidden"}`}
          >
            <p className="nav-group-title flex items-center gap-2 px-2 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--tone)]" />
              {c.label}
            </p>
            <ul className="space-y-0.5">
              {c.entries.map((e, i) => {
                const heading = e.section && e.section !== c.entries[i - 1]?.section;
                const active = current?.href === e.href && current.category === c.code;
                const draftBadge = e.slug === "automatisations" && drafts > 0;
                return (
                  <li key={e.href}>
                    {heading && (
                      <p
                        className={`nav-label px-2 pb-1 text-xs font-semibold text-muted ${i ? "pt-3" : "pt-0.5"}`}
                        data-nav-section
                      >
                        {e.section}
                      </p>
                    )}
                    <Link
                      href={draftBadge ? "/automatisations/brouillons" : e.href}
                      aria-current={
                        active ? (dynamicSub || (e.children?.length ?? 0) > 1 ? "true" : "page") : undefined
                      }
                      title={e.label}
                      className={navRow(active)}
                    >
                      <span className={iconTile}>
                        <NavIcon name={e.icon} />
                      </span>
                      {/* Audit design D-23 (v0.736) : libellé sur deux lignes au lieu d'être coupé (« Fournisseurs et p… »). */}
                      <span className={`nav-label line-clamp-2 flex-1 leading-snug ${e.phase ? "text-muted" : ""}`}>
                        {e.label}
                      </span>
                      {e.phase && (
                        <span className="nav-extra text-xs font-medium text-muted" title={`Prévu en phase ${e.phase}`}>
                          P{e.phase}
                        </span>
                      )}
                      {draftBadge && (
                        <span
                          className={pill}
                          aria-label={`${pluriel(drafts, "brouillon")} à valider`}
                          title={`${pluriel(drafts, "brouillon")} à valider`}
                        >
                          {drafts > 99 ? "99+" : drafts}
                        </span>
                      )}
                    </Link>
                    {active && <SubPagesList path={activePath} statics={e.children} parentLabel={e.label} />}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t border-border px-3 py-2.5">
        <div className="min-w-0 flex-1">{account}</div>
        <NavCollapse />
      </div>
    </nav>
  );
}
