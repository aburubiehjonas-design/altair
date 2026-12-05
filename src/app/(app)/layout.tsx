import { mfaAvailable } from "@/lib/auth/permissions";
import Link from "next/link";
import { FlaskConical, LogOut, ShieldAlert } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { unreadNotificationCount } from "@/lib/services/feedback";
import { countPendingDrafts } from "@/lib/services/automation-drafts";
import { PulsePrompt } from "@/components/feedback/pulse";
import { CURRENT_RELEASE } from "@/lib/releases";
import { TabBar } from "@/components/shell/tab-bar";
import { InstallHint } from "@/components/shell/install-hint";
import { ActiveSidebar } from "./active-sidebar";
import { seenRelease } from "@/lib/services/account";
import { requestDashboardLayout, requestMyEmployee } from "./request-cache";
import { navigationFor } from "@/lib/shell/navigation";
import { categoriesFor } from "@/lib/shell/categories";
import { MODULES, isModuleStarted } from "@/lib/modules/registry";
import { CategoryBar } from "@/components/shell/category-bar";
import { SideTools } from "@/components/shell/side-tools";
import { AltairMark } from "@/components/brand/logo";
import { viewFor } from "@/lib/modules/packs";
import { enterDemoAction, leaveDemoAction, switchOrganizationAction } from "./actions";
import { DemoToggle } from "@/components/shell/demo-toggle";
import { logoutAction } from "../login/actions";
import { OperatorBar } from "../tablette/operator-bar";
import { TabletTabs } from "../tablette/tablet-tabs";
import { CODE_IDLE_MINUTES } from "@/lib/services/tablets";

/** Initiales de la pastille de profil (deux lettres au plus). */
const initials = (name: string) => name.replace(/[^\p{L}\s-]/gu, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage();
  // Tablette HACCP appairée, salarié identifié par son code : l'HACCP seul, sans menu ni compte.
  if (s.tablet) return (
    <div className="min-h-dvh" data-tablet="haccp">
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-bg/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur lg:px-8">
        <AltairMark className="h-8 w-8" title="ALTAIR" />
        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">HACCP</span>
        <span className="ml-auto" />
        <OperatorBar name={s.tablet.operator?.name ?? s.user.displayName} establishment={s.tablet.device.establishmentName}
          {...(s.tablet.operator && !s.tablet.operator.employeeId ? { idleMinutes: CODE_IDLE_MINUTES, lockLabel: "Verrouiller" } : {})} />
      </header>
      <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 lg:px-8">{children}</main>
      <TabletTabs />
    </div>
  );
  const limited = !hasPermission(s.ctx, "dashboard.view");
  // Pastille « brouillons à valider » (K-144) : comptage filtré par droits et établissements, 0 sans droit.
  const [notes, seen, drafts, me, layout] = await Promise.all([unreadNotificationCount(s.ctx), seenRelease(s.ctx.userId),
    limited ? 0 : countPendingDrafts(s.ctx),
    hasPermission(s.ctx, "self.view") ? requestMyEmployee(s.ctx) : null, limited ? null : requestDashboardLayout(s.ctx)]);
  // Menu et onglets calculés depuis les droits réels (MET-001/002, UX-004) : aucun lien vers « Accès refusé ».
  const nav = navigationFor(s.ctx, { hasEmployee: !!me, preset: layout?.saved ? layout.preset : null, view: viewFor(s.org.modulePacks) });
  const categories = categoriesFor(nav.personal, nav.modules, (slug) => { const m = MODULES.find((x) => x.slug === slug); return !m || isModuleStarted(m); });
  const tools = (
    <SideTools search={nav.search} unread={notes} version={CURRENT_RELEASE.version} seenRelease={seen} platformAdmin={s.user.platformAdmin} before={<>
      <form action={switchOrganizationAction} className="nav-extra flex min-w-0 items-center gap-1.5 pb-1">
        <label htmlFor="org" className="sr-only">Organisation</label>
        <select id="org" name="organizationId" defaultValue={s.org.id} title="Changer de restaurant ou de société"
          className="h-9 min-w-0 flex-1 rounded-full border border-border bg-surface pl-3.5 font-display text-[13px] font-semibold text-fg shadow-xs">
          {s.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.isDemo ? " (démo)" : o.isTest ? " (test)" : ""}</option>)}
        </select>
        {s.orgs.length > 1 && <button className="h-9 shrink-0 rounded-full border border-border bg-surface px-3 text-xs font-medium text-muted shadow-xs hover:border-border-strong hover:text-fg" type="submit">Changer</button>}
      </form>
      {s.org.isTest && <p className="nav-extra mb-1 ml-1 inline-flex w-fit items-center rounded-full bg-info/15 px-2 py-0.5 text-[11px] font-semibold text-info" title="Société interne servant aux essais : ce n'est pas un vrai restaurant.">Société de test</p>}
      {s.user.platformAdmin && <DemoToggle inDemo={s.org.isDemo} action={s.org.isDemo ? leaveDemoAction : enterDemoAction} />}
    </>} />
  );
  const account = (
    <div className="flex min-w-0 items-center gap-1">
      <Link href="/profil" className="nav-item flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 hover:bg-surface/70" title="Mon profil et sécurité du compte">
        <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent font-display text-[11px] font-bold text-white">{initials(s.user.displayName)}</span>
        <span className="nav-label min-w-0 text-left">
          <span className="block truncate font-display text-[13px] font-semibold leading-tight text-fg">{s.user.displayName}</span>
          <span className="block truncate text-[11px] leading-tight text-muted">{ROLE_LABEL[s.ctx.role]}</span>
        </span>
      </Link>
      <form action={logoutAction} className="nav-extra">
        <button type="submit" className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg" aria-label="Se déconnecter" title="Se déconnecter"><LogOut className="h-4 w-4" /></button>
      </form>
    </div>
  );
  return (
    <div className="app-grid min-h-dvh bg-bg lg:grid">
      <input type="checkbox" id="nav-toggle" className="peer sr-only" aria-label="Afficher le menu de navigation" />
      <aside className="print:hidden fixed inset-y-0 left-0 z-40 w-[min(300px,88vw)] -translate-x-full overflow-hidden bg-bg transition-transform peer-checked:shadow-float duration-300 ease-soft peer-checked:translate-x-0 lg:sticky lg:top-0 lg:h-dvh lg:w-auto lg:translate-x-0 lg:shadow-none">
        <ActiveSidebar categories={categories} tools={tools} account={account} drafts={drafts} />
      </aside>
      <label htmlFor="nav-toggle" className="fixed inset-0 z-30 hidden bg-[#13213f]/40 backdrop-blur-[2px] peer-checked:block lg:hidden" aria-hidden />
      <div className="flex min-w-0 flex-col">
        {s.org.isDemo && (
          <div role="status" className="print:hidden flex items-center justify-center gap-2 bg-demo/10 px-4 py-1.5 text-center text-xs font-medium text-demo">
            <FlaskConical className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden />
            <span>ENVIRONNEMENT DE DÉMONSTRATION — tous les comptes sont affichés comme reliés, avec des données fictives isolées de vos vraies données. Rien n&apos;est envoyé à l&apos;extérieur.</span>
          </div>
        )}
        {mfaAvailable() && !s.org.isDemo && !s.user.mfaEnabled && (
          <div role="status" className="print:hidden flex items-center justify-center gap-2 bg-warning/10 px-4 py-1.5 text-center text-xs font-medium text-warning">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
            <span>La double authentification n&apos;est pas activée sur votre compte. <Link href="/profil" className="underline underline-offset-2">L&apos;activer maintenant</Link></span>
          </div>
        )}
        {/* En-tête : les catégories seules (les outils sont sous le logo, à gauche). */}
        <header className="print:hidden sticky top-0 z-20 flex h-16 items-center gap-2 bg-bg/90 px-3 backdrop-blur-xl lg:h-[72px] lg:px-6">
          <Link href="/" className="shrink-0 lg:hidden" aria-label="ALTAIR, accueil"><AltairMark className="h-8 w-8" title="" /></Link>
          <CategoryBar categories={categories} />
        </header>
        <div className="flex flex-1 flex-col bg-canvas lg:rounded-tl-[28px] lg:border-l lg:border-t lg:border-border">
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 lg:px-10 lg:py-9"><InstallHint />{children}</main>
          <footer className="print:hidden px-4 pb-[calc(var(--tabbar-h)+1.5rem)] text-[11px] text-muted lg:px-10">ALTAIR <Link href="/nouveautes" className="hover:text-fg">v{CURRENT_RELEASE.version}</Link> · <Link href="/connect" className="hover:text-fg">État des intégrations</Link> · Tout voir. Tout comprendre. Tout anticiper.</footer>
        </div>
      </div>
      {hasPermission(s.ctx, "feedback.use") && <PulsePrompt version={CURRENT_RELEASE.version} />}
      <TabBar tabs={nav.tabs} />
    </div>
  );
}
