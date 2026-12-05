import Link from "next/link";
import { FlaskConical, LogOut, Menu, Search, ShieldAlert } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { unreadTotal } from "@/lib/services/messaging";
import { unreadNotificationCount } from "@/lib/services/feedback";
import { countPendingDrafts } from "@/lib/services/automation-drafts";
import { FeedbackHeaderButtons } from "@/components/feedback/header-buttons";
import { PulsePrompt } from "@/components/feedback/pulse";
import { CURRENT_RELEASE } from "@/lib/releases";
import { TabBar } from "@/components/shell/tab-bar";
import { Badge } from "@/components/ui/primitives";
import { InstallHint } from "@/components/shell/install-hint";
import { ActiveSidebar } from "./active-sidebar";
import { seenRelease } from "@/lib/services/account";
import { requestDashboardLayout, requestMyEmployee } from "./request-cache";
import { navigationFor } from "@/lib/shell/navigation";
import { enterDemoAction, leaveDemoAction, switchOrganizationAction } from "./actions";
import { DemoToggle } from "@/components/shell/demo-toggle";
import { logoutAction } from "../login/actions";
import { OperatorBar } from "../tablette/operator-bar";
import { TabletTabs } from "../tablette/tablet-tabs";
import { ModuleTabs } from "../tablette/module-tabs";
import { TabletHeartbeat } from "../tablette/heartbeat";
import { TABLET_MODULES } from "@/lib/tablets/modules";

/** Initiales de la pastille de profil (deux lettres au plus). */
const initials = (name: string) => name.replace(/[^\p{L}\s-]/gu, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage();
  // Tablette de service appairée, salarié identifié par son code : ses modules seuls, sans menu ni compte.
  if (s.tablet) {
    const mods = s.tablet.operator?.modules ?? [];
    const haccpOnly = s.tablet.device.modules.every((m) => m === "haccp" || m === "reception");
    return (
      <div className="min-h-dvh" data-tablet={haccpOnly ? "haccp" : "modules"}>
        <TabletHeartbeat />
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur lg:px-8">
          <span className="text-sm font-semibold tracking-[0.3em]">ALTAIR</span>
          <span className="ml-auto" />
          <OperatorBar name={s.tablet.operator?.name ?? s.user.displayName} establishment={s.tablet.device.establishmentName} label={s.tablet.device.name} />
        </header>
        <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 lg:px-8">{children}</main>
        {haccpOnly ? <TabletTabs /> : <ModuleTabs items={mods.map((m) => ({ href: TABLET_MODULES[m].href, label: TABLET_MODULES[m].label }))} />}
      </div>
    );
  }
  const limited = !hasPermission(s.ctx, "dashboard.view");
  // Pastille « brouillons à valider » (K-144) : comptage filtré par droits et établissements, 0 sans droit.
  const [unread, notes, seen, drafts, me, layout] = await Promise.all([unreadTotal(s.ctx), unreadNotificationCount(s.ctx), seenRelease(s.ctx.userId),
    limited ? 0 : countPendingDrafts(s.ctx),
    hasPermission(s.ctx, "self.view") ? requestMyEmployee(s.ctx) : null, limited ? null : requestDashboardLayout(s.ctx)]);
  // Menu et onglets calculés depuis les droits réels (MET-001/002, UX-004) : aucun lien vers « Accès refusé ».
  const nav = navigationFor(s.ctx, { hasEmployee: !!me, preset: layout?.saved ? layout.preset : null });
  return (
    <div className="app-grid min-h-dvh lg:grid">
      <input type="checkbox" id="nav-toggle" className="peer sr-only" aria-label="Afficher le menu de navigation" />
      <aside className="print:hidden fixed inset-y-0 left-0 z-40 w-[min(280px,86vw)] -translate-x-full overflow-hidden border-r border-border bg-surface transition-transform peer-checked:shadow-float duration-300 ease-soft peer-checked:translate-x-0 lg:sticky lg:top-0 lg:h-dvh lg:w-auto lg:translate-x-0 lg:shadow-none">
        <ActiveSidebar personal={nav.personal} modules={nav.modules} limited={limited} unread={unread} drafts={drafts} seenRelease={seen} platformAdmin={s.user.platformAdmin} testOrganization={s.org.isTest} />
      </aside>
      <label htmlFor="nav-toggle" className="fixed inset-0 z-30 hidden bg-[#1d1a1b]/45 backdrop-blur-[2px] peer-checked:block lg:hidden" aria-hidden />
      <div className="min-w-0">
        {s.org.isDemo && (
          <div role="status" className="print:hidden flex items-center justify-center gap-2 border-b border-demo/25 bg-demo/10 px-4 py-1.5 text-center text-xs font-medium text-demo">
            <FlaskConical className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden />
            <span>ENVIRONNEMENT DE DÉMONSTRATION — tous les comptes sont affichés comme reliés, avec des données fictives isolées de vos vraies données. Rien n&apos;est envoyé à l&apos;extérieur.</span>
          </div>
        )}
        {!s.org.isDemo && !s.user.mfaEnabled && (
          <div role="status" className="print:hidden flex items-center justify-center gap-2 border-b border-warning/25 bg-warning/10 px-4 py-1.5 text-center text-xs font-medium text-warning">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
            <span>La double authentification n&apos;est pas activée sur votre compte. <Link href="/profil" className="underline underline-offset-2">L&apos;activer maintenant</Link></span>
          </div>
        )}
        <header className="print:hidden sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-bg/80 px-4 backdrop-blur-xl sm:gap-3 lg:px-8">
          <label htmlFor="nav-toggle" className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg lg:hidden" aria-label="Ouvrir le menu"><Menu className="h-5 w-5" /></label>
          <form action={switchOrganizationAction} className="flex min-w-0 items-center gap-2">
            <label htmlFor="org" className="sr-only">Organisation</label>
            <select id="org" name="organizationId" defaultValue={s.org.id} className="h-9 min-w-0 max-w-44 rounded-full border border-border bg-surface pl-3.5 text-[13px] font-semibold text-fg shadow-xs sm:max-w-52">
              {s.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.isDemo ? " (démo)" : o.isTest ? " (test)" : ""}</option>)}
            </select>
            {s.orgs.length > 1 && <button className="h-9 shrink-0 rounded-full border border-border bg-surface px-3 text-xs font-medium text-muted shadow-xs hover:border-border-strong hover:text-fg" type="submit">Changer</button>}
          </form>
          {s.user.platformAdmin && <DemoToggle inDemo={s.org.isDemo} action={s.org.isDemo ? leaveDemoAction : enterDemoAction} />}
          {s.org.isTest && <Badge tone="info" className="hidden xl:inline-flex" title="Société interne servant aux essais : ce n'est pas un vrai restaurant.">Société de test</Badge>}
          {!limited && (
            <form method="get" action="/recherche" role="search" className="relative ml-auto hidden min-w-0 flex-1 md:block md:max-w-xs" data-global-search>
              <label htmlFor="global-q" className="sr-only">Rechercher dans ALTAIR</label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input id="global-q" name="q" type="search" minLength={2} maxLength={60} placeholder="Rechercher : client, salarié, produit…" autoComplete="off"
                className="h-9 w-full min-w-0 rounded-full border border-border pl-9 pr-3 text-[13px] text-fg shadow-xs placeholder:text-muted" />
            </form>
          )}
          <div className={`${limited ? "ml-auto " : "md:ml-0 ml-auto "}flex shrink-0 items-center gap-0.5`}>
            <FeedbackHeaderButtons unread={notes} />
            <Link href="/profil" className="ml-1 flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1 hover:bg-surface-2 sm:pr-3" title="Mon profil et sécurité du compte">
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--accent),var(--aube))] text-[11px] font-bold text-white shadow-xs">{initials(s.user.displayName)}</span>
              <span className="hidden text-left sm:block">
                <span className="block max-w-36 truncate text-[13px] font-semibold leading-tight text-fg">{s.user.displayName}</span>
                <span className="block text-[11px] leading-tight text-muted">{ROLE_LABEL[s.ctx.role]}</span>
              </span>
              <span className="sr-only sm:hidden">Mon profil</span>
            </Link>
            <form action={logoutAction}>
              <button type="submit" className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg" aria-label="Se déconnecter" title="Se déconnecter"><LogOut className="h-4 w-4" /></button>
            </form>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 py-6 lg:px-8 lg:py-8"><InstallHint />{children}</main>
        <footer className="print:hidden px-4 pb-[calc(var(--tabbar-h)+1.5rem)] text-[11px] text-muted lg:px-8">ALTAIR <Link href="/nouveautes" className="hover:text-fg">v{CURRENT_RELEASE.version}</Link> · <Link href="/connect" className="hover:text-fg">État des intégrations</Link></footer>
      </div>
      {hasPermission(s.ctx, "feedback.use") && <PulsePrompt version={CURRENT_RELEASE.version} />}
      <TabBar tabs={nav.tabs} unread={unread} />
    </div>
  );
}
