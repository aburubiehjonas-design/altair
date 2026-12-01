import Link from "next/link";
import { LogOut, Menu, ShieldAlert, UserRound } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { unreadTotal } from "@/lib/services/messaging";
import { unreadNotificationCount } from "@/lib/services/feedback";
import { countPendingDrafts } from "@/lib/services/automation-drafts";
import { FeedbackHeaderButtons } from "@/components/feedback/header-buttons";
import { PulsePrompt } from "@/components/feedback/pulse";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { CURRENT_RELEASE } from "@/lib/releases";
import { TabBar } from "@/components/shell/tab-bar";
import { Badge } from "@/components/ui/primitives";
import { InstallHint } from "@/components/shell/install-hint";
import { ActiveSidebar } from "./active-sidebar";
import { seenRelease } from "@/lib/services/account";
import { enterDemoAction, leaveDemoAction, switchOrganizationAction } from "./actions";
import { DemoToggle } from "@/components/shell/demo-toggle";
import { logoutAction } from "../login/actions";
import { OperatorBar } from "../tablette/operator-bar";
import { TabletTabs } from "../tablette/tablet-tabs";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage();
  // Tablette HACCP appairée, salarié identifié par son code : l'HACCP seul, sans menu ni compte.
  if (s.tablet) return (
    <div className="min-h-dvh" data-tablet="haccp">
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur lg:px-8">
        <span className="text-sm font-semibold tracking-[0.3em]">ALTAIR</span>
        <span className="ml-auto" />
        <OperatorBar name={s.tablet.operator?.name ?? s.user.displayName} establishment={s.tablet.device.establishmentName} />
      </header>
      <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 lg:px-8">{children}</main>
      <TabletTabs />
    </div>
  );
  const limited = !hasPermission(s.ctx, "dashboard.view");
  const haccpOnly = limited && !hasPermission(s.ctx, "self.view");
  // Pastille « brouillons à valider » (K-144) : comptage filtré par droits et établissements, 0 sans droit.
  const [unread, notes, seen, drafts] = await Promise.all([unreadTotal(s.ctx), unreadNotificationCount(s.ctx), seenRelease(s.ctx.userId), limited ? 0 : countPendingDrafts(s.ctx)]);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[208px_minmax(0,1fr)]">
      <input type="checkbox" id="nav-toggle" className="peer sr-only" aria-label="Afficher le menu de navigation" />
      <aside className="print:hidden fixed inset-y-0 left-0 z-40 w-[248px] -translate-x-full lg:w-[208px] border-r border-border bg-surface transition-transform peer-checked:translate-x-0 lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0">
        <ActiveSidebar limited={limited} haccpOnly={haccpOnly} unread={unread} drafts={drafts} seenRelease={seen} platformAdmin={s.user.platformAdmin} testOrganization={s.org.isTest} />
      </aside>
      <label htmlFor="nav-toggle" className="fixed inset-0 z-30 hidden bg-black/50 peer-checked:block lg:hidden" aria-hidden />
      <div className="min-w-0">
        {s.org.isDemo && (
          <div role="status" className="print:hidden border-b border-demo/40 bg-demo/10 px-4 py-2 text-center text-xs font-medium text-demo">
            ENVIRONNEMENT DE DÉMONSTRATION — tous les comptes sont affichés comme reliés, avec des données fictives isolées de vos vraies données. Rien n&apos;est envoyé à l&apos;extérieur.
          </div>
        )}
        {!s.org.isDemo && !s.user.mfaEnabled && (
          <div role="status" className="print:hidden flex items-center justify-center gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs font-medium text-warning">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
            <span>La double authentification n&apos;est pas activée sur votre compte. <Link href="/profil" className="underline underline-offset-2">L&apos;activer maintenant</Link></span>
          </div>
        )}
        <header className="print:hidden sticky top-0 z-20 flex h-14 items-center gap-2 border-b sm:gap-3 border-border bg-bg/85 px-4 backdrop-blur lg:px-8">
          <label htmlFor="nav-toggle" className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-muted hover:bg-surface-2 lg:hidden" aria-label="Ouvrir le menu"><Menu className="h-5 w-5" /></label>
          <form action={switchOrganizationAction} className="flex items-center gap-2">
            <label htmlFor="org" className="sr-only">Organisation</label>
            <select id="org" name="organizationId" defaultValue={s.org.id} className="h-9 max-w-36 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg sm:max-w-56">
              {s.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.isDemo ? " (démo)" : o.isTest ? " (test)" : ""}</option>)}
            </select>
            {s.orgs.length > 1 && <button className="h-9 rounded-lg border border-border px-3 text-xs text-muted hover:text-fg" type="submit">Changer</button>}
          </form>
          {s.user.platformAdmin && <DemoToggle inDemo={s.org.isDemo} action={s.org.isDemo ? leaveDemoAction : enterDemoAction} />}
          {s.org.isTest && <Badge tone="info" className="hidden sm:inline-flex" title="Société interne servant aux essais : ce n'est pas un vrai restaurant.">Société de test</Badge>}
          {!limited && (
            <form method="get" action="/recherche" role="search" className="ml-auto hidden min-w-0 shrink md:block" data-global-search>
              <label htmlFor="global-q" className="sr-only">Rechercher dans ALTAIR</label>
              <input id="global-q" name="q" type="search" minLength={2} maxLength={60} placeholder="Rechercher : client, salarié, produit…" autoComplete="off"
                className="h-9 w-56 max-w-full rounded-lg border border-border bg-surface px-3 text-[13px] text-fg placeholder:text-muted lg:w-44 xl:w-72" />
            </form>
          )}
          <div className={`${limited ? "ml-auto " : "md:ml-0 ml-auto "}flex items-center gap-1`}>
            <FeedbackHeaderButtons unread={notes} />
            <Link href="/profil" className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-2" title="Mon profil et sécurité du compte">
              <span className="hidden text-right sm:block">
                <span className="block text-[13px] font-medium leading-tight text-fg">{s.user.displayName}</span>
                <span className="block text-[11px] leading-tight text-muted">{ROLE_LABEL[s.ctx.role]}</span>
              </span>
              <UserRound className="h-4 w-4 text-muted sm:hidden" aria-label="Mon profil" />
            </Link>
            <ThemeToggle />
            <form action={logoutAction}>
              <button type="submit" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label="Se déconnecter"><LogOut className="h-4 w-4" /></button>
            </form>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8 lg:py-8"><InstallHint />{children}</main>
        <footer className="print:hidden px-4 pb-[calc(var(--tabbar-h)+1.5rem)] text-[11px] text-muted lg:px-8">ALTAIR <Link href="/nouveautes" className="hover:text-fg">v{CURRENT_RELEASE.version}</Link> · <Link href="/connect" className="hover:text-fg">État des intégrations</Link></footer>
      </div>
      {hasPermission(s.ctx, "feedback.use") && <PulsePrompt version={CURRENT_RELEASE.version} />}
      <TabBar limited={limited} haccpOnly={haccpOnly} unread={unread} />
    </div>
  );
}
