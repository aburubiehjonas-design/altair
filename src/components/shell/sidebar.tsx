"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  BarChart3, Bell, BookOpen, Boxes, Briefcase, Building2, CalendarCheck, CalendarDays, CalendarRange, ChefHat, ChevronDown, Circle, ClipboardCheck, ClipboardList,
  Contact, FileBarChart, FileSignature, FolderOpen, HandCoins, KeyRound, Landmark, LayoutDashboard, LayoutGrid, Lightbulb, LineChart, ListChecks, Mail, MapPin, Megaphone,
  MessageSquare, Network, PackageSearch, Palette, Plug, Receipt, Search, Settings, Share2, ShieldCheck, Sparkles, Star, Tablet, Target, Timer, TrendingUp, Truck,
  UserRound, Users, Workflow, Wrench, Zap, type LucideIcon,
} from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import { NavCollapse } from "./nav-collapse";
import { CURRENT_RELEASE } from "@/lib/releases";
import { WhatsNewLink } from "./whats-new";
import { isActive, type MenuCategory, type MenuItem } from "@/lib/shell/menu";
import { toggleNavFavoriteAction } from "@/app/(app)/actions";

const ICONS: Record<string, LucideIcon> = {
  BarChart3, Bell, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarDays, CalendarRange, ChefHat, ClipboardCheck, ClipboardList, Contact, FileBarChart, FileSignature,
  FolderOpen, HandCoins, KeyRound, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, MapPin, Megaphone, Network, PackageSearch, Palette, Plug, Receipt, Search,
  Settings, Share2, ShieldCheck, Sparkles, Star, Tablet, Target, Timer, TrendingUp, Truck, Users, Workflow, Wrench, Zap,
};
function Icon({ name, className = "h-4 w-4 shrink-0" }: { name: string; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className={className} aria-hidden />;
}

const PERSONAL = [
  { href: "/moi", label: "Mon planning", icon: CalendarDays, match: (p: string) => p === "/moi" },
  { href: "/moi/pointer", label: "Pointer", icon: Timer, match: (p: string) => p.startsWith("/moi/pointer") },
  { href: "/moi/equipe", label: "L'équipe", icon: Users, match: (p: string) => p.startsWith("/moi/equipe") },
  { href: "/service", label: "Mon service", icon: ClipboardCheck, match: (p: string) => p.startsWith("/service") },
  { href: "/messages", label: "Messages", icon: MessageSquare, match: (p: string) => p.startsWith("/messages") },
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") },
  { href: "/taches", label: "Tâches du jour", icon: ListChecks, match: (p: string) => p.startsWith("/taches") },
  { href: "/maintenance/panne", label: "Signaler une panne", icon: Wrench, match: (p: string) => p.startsWith("/maintenance") },
  { href: "/idees", label: "Idées et suggestions", icon: Lightbulb, match: (p: string) => p.startsWith("/idees") },
  { href: "/moi/profil", label: "Mon profil", icon: UserRound, match: (p: string) => p.startsWith("/moi/profil") },
  { href: "/pointeuse/borne", label: "Pointeuse", icon: Timer, match: (p: string) => p.startsWith("/pointeuse") },
  { href: "/profil", label: "Mon compte", icon: UserRound, match: (p: string) => p.startsWith("/profil") },
];

const item = (active: boolean, started = true) =>
  `nav-item group relative flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] ${active ? "bg-accent-soft font-semibold text-accent before:absolute before:-left-3 before:top-1.5 before:h-5 before:w-[3px] before:rounded-r-full before:bg-accent" : started ? "font-medium text-fg/75 hover:bg-surface-2 hover:text-fg" : "text-muted hover:bg-surface-2 hover:text-fg/80"}`;
const pill = "nav-extra grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-bold text-white";
const groupTitle = "nav-group-title px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted";

/**
 * Menu latéral (cahier des charges V2, § 2) : favoris en tête, puis « Mon espace » et les catégories (Pilotage, Finances,
 * Ressources humaines, Exploitation, Commercial, Marketing, Administration), chacune repliée tant qu'on ne l'ouvre pas.
 * La catégorie de la page en cours s'ouvre seule ; ouvrir une catégorie referme les autres (menu court).
 * `menu` est calculé côté serveur depuis les droits réels (`menuFor`) : aucun lien ne mène à « Accès refusé ».
 * Ctrl+K (⌘K sur Mac) place le curseur dans la recherche globale.
 */
export function Sidebar({ activePath, personal, menu, favorites: initialFavorites = [], limited = false, unread = 0, drafts = 0, seenRelease = null, platformAdmin = false, testOrganization = false }: {
  activePath: string; personal: readonly string[]; menu: readonly MenuCategory[]; favorites?: readonly string[]; limited?: boolean; unread?: number; drafts?: number;
  seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean;
}) {
  const router = useRouter();
  const activeCategory = menu.find((c) => c.items.some((i) => isActive(i, activePath)))?.id ?? null;
  const personalItems = PERSONAL.filter((x) => personal.includes(x.href));
  const personalActive = personalItems.some((x) => x.match(activePath));
  const fallback = activeCategory ?? (personalActive || limited || !menu.length ? "moi" : null);
  const [open, setOpen] = useState<string | null>(fallback);
  const [favorites, setFavorites] = useState<string[]>([...initialFavorites]);
  const [notice, setNotice] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Changement de page : la catégorie de la page s'ouvre (les autres se referment).
  useEffect(() => { if (activeCategory) setOpen(activeCategory); }, [activeCategory]);
  useEffect(() => setFavorites([...initialFavorites]), [initialFavorites]);

  // Raccourci clavier de la recherche globale.
  useEffect(() => {
    if (limited) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const input = document.getElementById("global-q") as HTMLInputElement | null;
        if (input && input.offsetParent !== null) input.focus(); else router.push("/recherche");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [limited, router]);

  const toggleFavorite = (id: string) => {
    const before = favorites;
    setFavorites(before.includes(id) ? before.filter((x) => x !== id) : [...before, id]);
    setNotice(null);
    startTransition(async () => {
      const r = await toggleNavFavoriteAction(id);
      if (r.ok) setFavorites(r.favorites); else { setFavorites(before); setNotice(r.message); }
    });
  };

  const all = menu.flatMap((c) => c.items);
  const favItems = favorites.map((id) => all.find((i) => i.id === id)).filter((x): x is MenuItem => !!x);

  const entry = (m: MenuItem, where: string) => {
    const active = isActive(m, activePath);
    const fav = favorites.includes(m.id);
    const draftBadge = m.id === "automatisations" && drafts > 0;
    return (
      <li key={`${where}-${m.id}`} className="group/fav relative flex items-center" data-menu-entry={m.id}>
        <Link href={draftBadge ? "/automatisations/brouillons" : m.href} aria-current={active ? "page" : undefined} title={m.label} className={`${item(active, m.started)}${fav ? " pr-8" : ""}`}>
          <span className={active ? "text-accent" : "text-muted group-hover:text-fg"}><Icon name={m.icon} /></span>
          <span className="nav-label flex-1 truncate">{m.label}</span>
          {!m.started && m.phase !== null && <span className="nav-extra text-[9px] font-medium text-muted" title={`Prévu en phase ${m.phase}`}>P{m.phase}</span>}
          {draftBadge && <span className={pill} aria-label={`${drafts} brouillon(s) à valider`} title={`${drafts} brouillon(s) à valider`}>{drafts > 99 ? "99+" : drafts}</span>}
        </Link>
        <button type="button" onClick={() => toggleFavorite(m.id)} aria-pressed={fav} data-favorite-toggle={m.id}
          aria-label={fav ? `Retirer ${m.label} des favoris` : `Ajouter ${m.label} aux favoris`} title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
          className={`nav-extra absolute right-0.5 top-0.5 grid h-7 w-7 place-items-center rounded-md bg-surface/90 hover:bg-surface-2 focus-visible:opacity-100 ${fav ? "text-aube" : "text-muted opacity-0 group-hover/fav:opacity-100"}`}>
          <Star className={`h-3.5 w-3.5 ${fav ? "fill-current" : ""}`} aria-hidden />
        </button>
      </li>
    );
  };

  const category = (id: string, label: string, icon: React.ReactNode, children: React.ReactNode, hasActive: boolean, badge?: React.ReactNode) => {
    const isOpen = open === id;
    return (
      <div key={id} className="nav-group mt-1" data-menu-category={id}>
        <button type="button" onClick={() => setOpen(isOpen ? null : id)} aria-expanded={isOpen} aria-controls={`nav-cat-${id}`} title={label}
          className={`nav-item flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-semibold ${hasActive ? "text-accent" : "text-fg/85"} hover:bg-surface-2 hover:text-fg`}>
          <span className={hasActive ? "text-accent" : "text-muted"}>{icon}</span>
          <span className="nav-label flex-1 truncate text-left">{label}</span>
          {!isOpen && badge}
          <ChevronDown className={`nav-extra h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {isOpen && <ul id={`nav-cat-${id}`} className="mb-1 ml-3 border-l border-border/70 pl-2">{children}</ul>}
      </div>
    );
  };

  return (
    <nav aria-label="Navigation principale" className="flex h-full flex-col bg-surface">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
        <Link href="/" className="nav-item flex min-w-0 items-center rounded-lg" title="ALTAIR — tableau de bord">
          <AltairWordmark />
        </Link>
      </div>
      {testOrganization && (
        <p className="nav-extra mx-4 mb-2 inline-flex w-fit items-center rounded-full bg-info/15 px-2 py-0.5 text-[11px] font-semibold text-info" title="Société interne servant aux essais : ce n'est pas un vrai restaurant.">Société de test</p>
      )}
      <div className="space-y-0.5 border-b border-border px-3 pb-3">
        {platformAdmin && (
          <Link href="/plateforme" aria-current={activePath.startsWith("/plateforme") ? "page" : undefined} title="Plateforme" className={item(activePath.startsWith("/plateforme"))}>
            <Building2 className="h-4 w-4 shrink-0" aria-hidden /><span className="nav-label flex-1 truncate">Plateforme</span>
          </Link>
        )}
        {!limited && (
          <Link href="/recherche" aria-current={activePath.startsWith("/recherche") ? "page" : undefined} data-search-link title="Rechercher (Ctrl+K)" className={item(activePath.startsWith("/recherche"))}>
            <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="nav-label flex-1 truncate">Rechercher</span>
            <kbd className="nav-extra hidden rounded border border-border px-1 font-sans text-[10px] text-muted lg:inline">Ctrl K</kbd>
          </Link>
        )}
        <WhatsNewLink version={CURRENT_RELEASE.version} seen={seenRelease} active={activePath.startsWith("/nouveautes")} className={item(activePath.startsWith("/nouveautes"))} />
      </div>
      <div className="nav-scroll flex-1 overflow-y-auto px-3 pb-6">
        {favItems.length > 0 && (
          <div className="nav-group mt-4" data-menu-favorites>
            <p className={groupTitle}>Favoris</p>
            <ul>{favItems.map((m) => entry(m, "fav"))}</ul>
          </div>
        )}
        {notice && <p role="status" className="nav-extra mx-2.5 mt-2 text-[11px] text-warning">{notice}</p>}
        <div className={favItems.length ? "mt-4" : "mt-3"}>
          {personalItems.length > 0 && category("moi", "Mon espace", <UserRound className="h-4 w-4 shrink-0" aria-hidden />, personalItems.map((x) => {
            const active = x.match(activePath);
            return (
              <li key={x.href}>
                <Link href={x.href} aria-current={active ? "page" : undefined} title={x.label} className={item(active)}>
                  <span className={active ? "text-accent" : "text-muted group-hover:text-fg"}><x.icon className="h-4 w-4 shrink-0" aria-hidden /></span>
                  <span className="nav-label flex-1 truncate">{x.label}</span>
                  {x.href === "/messages" && unread > 0 && <span className={pill} aria-label={`${unread} message(s) non lu(s)`}>{unread}</span>}
                </Link>
              </li>
            );
          }), personalActive, unread > 0 && personalItems.some((x) => x.href === "/messages") ? <span className={pill} aria-label={`${unread} message(s) non lu(s)`}>{unread}</span> : undefined)}
          {menu.map((c) => category(c.id, c.label, <Icon name={c.icon} />, c.items.map((m) => entry(m, c.id)), c.id === activeCategory,
            drafts > 0 && c.items.some((m) => m.id === "automatisations") ? <span className={pill} aria-label={`${drafts} brouillon(s) à valider`}>{drafts > 99 ? "99+" : drafts}</span> : undefined))}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2.5">
        <p className="nav-label min-w-0 pl-1 font-serif text-[12.5px] italic leading-tight text-muted">Tout voir. Tout comprendre. Tout anticiper.</p>
        <NavCollapse />
      </div>
    </nav>
  );
}
