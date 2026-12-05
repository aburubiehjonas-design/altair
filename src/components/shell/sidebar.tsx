import Link from "next/link";
import { Bell, Building2, CalendarDays, Circle, Lightbulb, MessageSquare, Search, UserRound, type LucideIcon, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, ClipboardCheck, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Percent, Palette, Plug, Receipt, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Target, Timer, TrendingUp, Truck, Users, Workflow, Wrench } from "lucide-react";
import { isModuleStarted, visibleModules, type ModuleDef } from "@/lib/modules/registry";
import { AltairWordmark } from "@/components/brand/logo";
import { NavCollapse } from "./nav-collapse";
import { CURRENT_RELEASE } from "@/lib/releases";
import { WhatsNewLink } from "./whats-new";
import { MENU_ALSO } from "@/lib/shell/navigation";

const GROUPS: ModuleDef["group"][] = ["Pilotage", "Finance", "Opérations", "Équipe", "Clients", "Croissance", "Système"];

const ICONS: Record<string, LucideIcon> = { Bell, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, ClipboardCheck, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Percent, Palette, Plug, Receipt, Search, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Target, Timer, TrendingUp, Truck, Users, Workflow, Wrench };

function Icon({ name }: { name: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className="h-4 w-4 shrink-0" aria-hidden />;
}

const PERSONAL = [
  { href: "/moi", label: "Mon planning", icon: CalendarDays, match: (p: string) => p === "/moi" },
  { href: "/moi/pointer", label: "Pointer", icon: Timer, match: (p: string) => p.startsWith("/moi/pointer") },
  { href: "/moi/equipe", label: "L'équipe", icon: Users, match: (p: string) => p.startsWith("/moi/equipe") },
  { href: "/moi/challenges", label: "Mes challenges", icon: Target, match: (p: string) => p.startsWith("/moi/challenges") },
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

/**
 * `personal` et `modules` : entrées accessibles, calculées depuis les droits réels (`navigationFor`, MET-001/002) ;
 * `limited` : compte sans tableau de bord (pas de recherche). `unread` : messages non lus.
 * `drafts` : brouillons d'automatisation à valider (K-144) ; s'il y en a, l'entrée « Automatisations » mène à `/automatisations/brouillons`
 * (page ouverte à toute personne pouvant valider un brouillon) et porte une pastille.
 * `platformAdmin` : lien vers la console de la plateforme (le droit est revérifié côté serveur sur la page) ; `testOrganization` : pastille « Société de test ».
 */
const item = (active: boolean, started = true) =>
  `nav-item group relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] ${active ? "bg-accent-soft font-semibold text-accent before:absolute before:-left-3 before:top-1.5 before:h-5 before:w-[3px] before:rounded-r-full before:bg-accent" : started ? "font-medium text-fg/75 hover:bg-surface-2 hover:text-fg" : "text-muted hover:bg-surface-2 hover:text-fg/80"}`;
const pill = "nav-extra grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-bold text-white";
const groupTitle = "nav-group-title px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted";

export function Sidebar({ activePath, personal, modules, limited = false, unread = 0, drafts = 0, seenRelease = null, platformAdmin = false, testOrganization = false }: { activePath: string; personal: readonly string[]; modules: readonly string[]; limited?: boolean; unread?: number; drafts?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return (
    <nav aria-label="Navigation principale" className="flex h-full flex-col bg-surface">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
        <Link href="/" className="nav-item flex min-w-0 items-center rounded-lg" title="ALTAIR — centre de commande">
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
          <Link href="/recherche" aria-current={activePath.startsWith("/recherche") ? "page" : undefined} data-search-link title="Rechercher" className={item(activePath.startsWith("/recherche"))}>
            <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="nav-label flex-1 truncate">Rechercher</span>
          </Link>
        )}
        <WhatsNewLink version={CURRENT_RELEASE.version} seen={seenRelease} active={activePath.startsWith("/nouveautes")} className={item(activePath.startsWith("/nouveautes"))} />
      </div>
      <div className="nav-scroll flex-1 overflow-y-auto px-3 pb-6">
        <div className="nav-group mt-4">
          <p className={groupTitle}>Mon espace</p>
          <ul>
            {PERSONAL.filter((x) => personal.includes(x.href)).map((x) => {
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
            })}
          </ul>
        </div>
        {GROUPS.map((g) => ({ g, list: visibleModules().filter((m) => m.group === g && modules.includes(m.slug)) })).filter((x) => x.list.length).map(({ g, list }) => (
          <div key={g} className="nav-group mt-5">
            <p className={groupTitle}>{g}</p>
            <ul>
              {list.map((m) => {
                const active = m.href === "/" ? activePath === "/" : activePath.startsWith(m.href) || (MENU_ALSO[m.slug] ?? []).some((h) => activePath.startsWith(h));
                const started = isModuleStarted(m);
                const draftBadge = m.slug === "automatisations" && drafts > 0;
                return (
                  <li key={m.slug}>
                    <Link
                      href={draftBadge ? "/automatisations/brouillons" : m.href}
                      aria-current={active ? "page" : undefined}
                      title={m.label}
                      className={item(active, started)}
                    >
                      <span className={active ? "text-accent" : "text-muted group-hover:text-fg"}><Icon name={m.icon} /></span>
                      <span className="nav-label flex-1 truncate">{m.label}</span>
                      {!started && <span className="nav-extra text-[9px] font-medium text-muted" title={`Prévu en phase ${m.phase}`}>P{m.phase}</span>}
                      {draftBadge && <span className={pill} aria-label={`${drafts} brouillon(s) à valider`} title={`${drafts} brouillon(s) à valider`}>{drafts > 99 ? "99+" : drafts}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2.5">
        <p className="nav-label min-w-0 pl-1 font-serif text-[12.5px] italic leading-tight text-muted">Tout voir. Tout comprendre. Tout anticiper.</p>
        <NavCollapse />
      </div>
    </nav>
  );
}
