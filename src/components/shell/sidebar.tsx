import Link from "next/link";
import { ArrowLeftRight, Bell, Building2, CalendarDays, Circle, Lightbulb, MessageSquare, Search, UserRound, type LucideIcon, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, ClipboardCheck, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Palette, Plug, Receipt, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Target, Timer, TrendingUp, Truck, Users, Workflow, Wrench } from "lucide-react";
import { isModuleStarted, visibleModules, type ModuleDef } from "@/lib/modules/registry";
import { AltairWordmark } from "@/components/brand/logo";
import { CURRENT_RELEASE } from "@/lib/releases";
import { WhatsNewLink } from "./whats-new";

const GROUPS: ModuleDef["group"][] = ["Pilotage", "Finance", "Opérations", "Équipe", "Clients", "Croissance", "Système"];

const ICONS: Record<string, LucideIcon> = { Bell, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, ClipboardCheck, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Palette, Plug, Receipt, Search, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Target, Timer, TrendingUp, Truck, Users, Workflow, Wrench };

function Icon({ name }: { name: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className="h-4 w-4 shrink-0" aria-hidden />;
}

const PERSONAL = [
  { href: "/moi", label: "Mon planning", icon: CalendarDays, match: (p: string) => p === "/moi" },
  { href: "/moi/pointer", label: "Pointer", icon: Timer, match: (p: string) => p.startsWith("/moi/pointer") },
  { href: "/moi/echanges", label: "Échanges de shift", icon: ArrowLeftRight, match: (p: string) => p.startsWith("/moi/echanges") },
  { href: "/moi/equipe", label: "L'équipe", icon: Users, match: (p: string) => p.startsWith("/moi/equipe") },
  { href: "/service", label: "Mon service", icon: ClipboardCheck, match: (p: string) => p.startsWith("/service") },
  { href: "/messages", label: "Messages", icon: MessageSquare, match: (p: string) => p.startsWith("/messages") },
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") },
  { href: "/taches", label: "Tâches du jour", icon: ListChecks, match: (p: string) => p.startsWith("/taches") },
  { href: "/maintenance/panne", label: "Signaler une panne", icon: Wrench, match: (p: string) => p.startsWith("/maintenance") },
  { href: "/idees", label: "Idées et suggestions", icon: Lightbulb, match: (p: string) => p.startsWith("/idees") },
  { href: "/moi/profil", label: "Mon profil", icon: UserRound, match: (p: string) => p.startsWith("/moi/profil") },
];
/** Compte « Cuisine » : son service du jour, l'HACCP, les tâches, les pannes et la borne de pointage. */
const HACCP_ONLY = ["/service", "/haccp", "/taches", "/maintenance/panne", "/idees"];
const LIMITED_ONLY = ["/service", "/moi/equipe", "/haccp", "/taches", "/maintenance/panne"];

/**
 * `limited` : compte « Employé », seul l'espace personnel est proposé ; `haccpOnly` : compte « Cuisine ». `unread` : messages non lus.
 * `drafts` : brouillons d'automatisation à valider (K-144) ; s'il y en a, l'entrée « Automatisations » mène à `/automatisations/brouillons`
 * (page ouverte à toute personne pouvant valider un brouillon) et porte une pastille.
 * `platformAdmin` : lien vers la console de la plateforme (le droit est revérifié côté serveur sur la page) ; `testOrganization` : pastille « Société de test ».
 */
export function Sidebar({ activePath, limited = false, haccpOnly = false, unread = 0, drafts = 0, seenRelease = null, platformAdmin = false, testOrganization = false }: { activePath: string; limited?: boolean; haccpOnly?: boolean; unread?: number; drafts?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return (
    <nav aria-label="Navigation principale" className="flex h-full flex-col">
      <Link href="/" className="flex h-16 items-center px-5"><AltairWordmark /></Link>
      {testOrganization && (
        <p className="mx-5 -mt-2 mb-2 inline-flex w-fit items-center rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-[11px] font-medium text-info" title="Société interne servant aux essais : ce n'est pas un vrai restaurant.">Société de test</p>
      )}
      <div className="border-b border-border px-3 pb-2">
        {platformAdmin && (
          <Link href="/plateforme" aria-current={activePath.startsWith("/plateforme") ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${activePath.startsWith("/plateforme") ? "bg-accent-soft text-fg" : "text-fg/85 hover:bg-surface-2"}`}>
            <Building2 className="h-4 w-4 shrink-0" aria-hidden /><span className="flex-1 truncate">Plateforme</span>
          </Link>
        )}
        {!limited && (
          <Link href="/recherche" aria-current={activePath.startsWith("/recherche") ? "page" : undefined} data-search-link
            className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${activePath.startsWith("/recherche") ? "bg-accent-soft text-fg" : "text-fg/85 hover:bg-surface-2"}`}>
            <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="flex-1 truncate">Rechercher</span>
          </Link>
        )}
        <WhatsNewLink version={CURRENT_RELEASE.version} seen={seenRelease} active={activePath.startsWith("/nouveautes")} />
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-6">
        <div className="mt-4">
          <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted/70">Mon espace</p>
          <ul>
            {(haccpOnly ? [...PERSONAL.filter((x) => HACCP_ONLY.includes(x.href)), { href: "/pointeuse/borne", label: "Pointeuse", icon: Timer, match: (p: string) => p.startsWith("/pointeuse") }, { href: "/profil", label: "Mon compte", icon: UserRound, match: (p: string) => p.startsWith("/profil") }]
              : PERSONAL.filter((x) => limited || !LIMITED_ONLY.includes(x.href))).map((x) => {
              const active = x.match(activePath);
              return (
                <li key={x.href}>
                  <Link href={x.href} aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${active ? "bg-accent-soft text-fg" : "text-fg/85 hover:bg-surface-2"}`}>
                    <span className={active ? "text-accent" : ""}><x.icon className="h-4 w-4 shrink-0" aria-hidden /></span>
                    <span className="flex-1 truncate">{x.label}</span>
                    {x.href === "/messages" && unread > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white" aria-label={`${unread} message(s) non lu(s)`}>{unread}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        {!limited && GROUPS.map((g) => (
          <div key={g} className="mt-4">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted/70">{g}</p>
            <ul>
              {visibleModules().filter((m) => m.group === g).map((m) => {
                const active = m.href === "/" ? activePath === "/" : activePath.startsWith(m.href);
                const started = isModuleStarted(m);
                const draftBadge = m.slug === "automatisations" && drafts > 0;
                return (
                  <li key={m.slug}>
                    <Link
                      href={draftBadge ? "/automatisations/brouillons" : m.href}
                      aria-current={active ? "page" : undefined}
                      className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${active ? "bg-accent-soft text-fg" : started ? "text-fg/85 hover:bg-surface-2" : "text-muted hover:bg-surface-2 hover:text-fg/80"}`}
                    >
                      <span className={active ? "text-accent" : ""}><Icon name={m.icon} /></span>
                      <span className="flex-1 truncate">{m.label}</span>
                      {!started && <span className="text-[9px] font-medium text-muted/60" title={`Prévu en phase ${m.phase}`}>P{m.phase}</span>}
                      {draftBadge && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white" aria-label={`${drafts} brouillon(s) à valider`} title={`${drafts} brouillon(s) à valider`}>{drafts > 99 ? "99+" : drafts}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <p className="border-t border-border px-5 py-3 text-[10px] leading-snug text-muted">Tout voir. Tout comprendre.<br />Tout anticiper.</p>
    </nav>
  );
}
