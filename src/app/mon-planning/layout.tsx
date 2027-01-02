import "../application.css";
import { Fragment, Suspense, type ReactNode } from "react";
import { NavProgress } from "@/components/shell/nav-progress";
import { KeepScroll } from "@/components/shell/keep-scroll";
import { BackCloses, FocusOnScreen, KeepFolds, ShowReply } from "@/components/shell/plus-tard";
import { CircleHelp, LogOut } from "lucide-react";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { AltairMark } from "@/components/brand/logo";
import { ManifestSync } from "@/components/shell/manifest-sync";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { otherToolsHref } from "@/lib/team/my-space";
import { mySignatures } from "@/lib/services/team/signatures-signataire";
import { phoneClockOpen } from "@/lib/services/team/clock-telephone";
import { mustChangePassword } from "@/lib/services/team/own-password";
import Link from "next/link";
import { logoutAction } from "../login/actions";
import { AppareilAncien } from "./appareil-ancien";
import { MyAppTabs } from "./tabs";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { OfflinePlanning } from "@/components/pwa/offline-planning";
import { StoreAppFiles } from "@/components/shell/store-app-files";
import { DayWatch } from "@/components/shell/store-app-only";
import { AppPushBridge } from "@/components/shell/app-push";
import { StoreAppUpdate } from "@/components/shell/store-app-update";
import { PullToRefresh } from "@/components/shell/pull-to-refresh";
import { cookies, headers } from "next/headers";
import { MyHelpLink } from "@/components/help/my-help-link";
import { storeAppFromUserAgent, storeAppsForAccess } from "@/lib/pwa/store-apps";
import { myEmployee } from "@/lib/services/team/my-employee";
import { accessAdmins } from "@/lib/services/account/members";
import { AppNotIncluded } from "@/components/shell/app-not-included";
import { logged } from "@/lib/fallback";
import { unreadNotificationCount } from "@/lib/services/core/feedback";
import { KeepInput } from "@/components/shell/keep-input";
import { RefusalNotice } from "@/components/shell/refusal-notice";
import { REFUSAL_COOKIE } from "@/lib/actions/refusal";
import { CompanySwitch } from "@/components/team/my-space/company-switch";
import { KeptPunches } from "@/components/team/my-space/kept-punches";
import { ClosedAccount } from "@/components/team/my-space/closed-account";
import { FreshSpace } from "@/components/team/my-space/fresh-space";
import { NotificationBell } from "@/components/notifications/bell";
import { WebPushKeep } from "@/components/notifications/web-push-keep";
import type { AccessContext } from "@/lib/auth/permissions";

/**
 * Application salarié « Mon espace » (v0.276) : Espace salarié et Mon planning réunis (demande du porteur, 08/12/2026).
 * Planning, Absences, Documents, Moi ; barre du bas sur téléphone, menu à gauche sur tablette. Aucun menu d'ALTAIR.
 * Le salarié se connecte avec l'e-mail et le mot de passe créés par son responsable (Équipe › fiche › Accès).
 */
export const metadata = {
  ...moduleAppMetadata("mon-planning"),
  title: { default: "Mon espace", template: "%s · Mon espace" },
};

/** La page ouverte, sous les rappels de mot de passe et de signature. */
async function EspacePrincipal({
  self,
  ctx,
  s,
  savedAt,
  storeApp,
  ownPassword,
  children,
}: {
  self: boolean;
  ctx: AccessContext | null;
  s: Awaited<ReturnType<typeof currentSession>>;
  savedAt: string;
  storeApp: Awaited<ReturnType<typeof storeAppFromUserAgent>>;
  ownPassword: boolean;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-5 md:max-w-5xl md:px-8 md:pb-10 md:pt-8">
      <Suspense fallback={null}>
        <NavProgress />
        {/* Les veilleurs du logiciel, absents d'ici : « Retour » d'Android quittait la page avec une fenêtre ouverte,
            et une réponse ou un champ pouvait rester sous la barre du bas (C11-187). */}
        <BackCloses />
        <ShowReply />
        <FocusOnScreen />
        <KeepFolds />
        <KeepScroll />
        <DayWatch />
        {self && <FreshSpace copie={savedAt} allume />}
      </Suspense>
      {/* Connexion expirée ou réseau coupé pendant un envoi : la saisie revient dans son formulaire (tour 33). */}
      <RefusalNotice name={REFUSAL_COOKIE} value={(await cookies()).get(REFUSAL_COOKIE)?.value ?? null} />
      {ctx && s && (
        <ClosedAccount key={`${s.user.id}:${ctx.organizationId}`} owner={`${s.user.id}:${ctx.organizationId}`} />
      )}
      {ctx && s && <KeepInput owner={`${s.user.id}:${ctx.organizationId}`} />}
      <OfflinePlanning
        savedAt={savedAt}
        proprietaire={ctx && s && !s.assistance ? `${s.user.id}:${ctx.organizationId}` : null}
      />
      {ctx && s && <CompanySwitch key={ctx.organizationId} orgs={s.orgs} current={ctx.organizationId} />}
      {ctx && self && s && !s.assistance && <KeptPunches userId={s.user.id} orgId={ctx.organizationId} />}
      {storeApp && <StoreAppUpdate />}
      {storeApp && <PullToRefresh />}
      {ctx && s && storeApp && !s.assistance && <AppPushBridge />}
      {ctx && s && !storeApp && !s.assistance && <WebPushKeep userId={s.user.id} orgId={ctx.organizationId} />}
      <StoreAppFiles />
      {ownPassword ? (
        <Link
          href="/mon-planning/moi#mot-de-passe"
          data-own-password
          className="mb-4 block rounded-tile border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-fg"
        >
          <strong>Choisissez votre propre mot de passe.</strong> Celui donné par votre responsable ne permet pas de
          signer vos plannings et documents. Moi › Mot de passe.
        </Link>
      ) : null}
      {/* Une page par société : l'écran de refus de l'une restait affiché après le passage à l'autre (tour 42). */}
      <Fragment key={`page-${ctx?.organizationId ?? ""}`}>{children}</Fragment>
    </main>
  );
}

export default async function MyPlanningAppLayout({ children }: { children: ReactNode }) {
  const s = await currentSession();
  const ctx = s?.ctx && !s.tablet ? s.ctx : null;
  const self = !!ctx && hasPermission(ctx, "self.view");
  // v0.679 (« plus rapide ») : les quatre lectures du cadre partent ensemble au lieu de l'une après l'autre.
  const [toSign, showPointer, hdrs, ownPassword, notes] = await Promise.all([
    self
      ? mySignatures(ctx)
          .catch(logged("mon-planning", []))
          .then((xs) => xs.filter((x) => x.status === "en_attente" && x.expiresAt > new Date()).length)
      : 0,
    // v0.679 (Jonas, 20/12 : « si pas activé pointer avec téléphone enlever la case ») : l'onglet « Pointer » n'apparaît que
    // si le pointage au téléphone est activé. Le QR code de la borne ouvre toujours /mon-planning/pointer avec son lien.
    self ? phoneClockOpen(ctx).catch(() => true) : true,
    headers(),
    // RHP-05 (v0.597) : mot de passe donné par le responsable, à remplacer avant de pouvoir signer.
    ctx && s ? mustChangePassword(s.user.id).catch(logged("mon-planning", false)) : false,
    ctx ? unreadNotificationCount(ctx).catch(logged("mon-planning", 0)) : 0,
  ]);
  // Notifications dans l'appli PLANNING (AP-04, audit applis v0.571) : le pont n'était monté que dans les pages ALTAIR.
  const ua = hdrs.get("user-agent");
  const storeApp = storeAppFromUserAgent(ua);
  const other = ctx ? otherToolsHref(ctx, storeApp) : null;
  // AP2-07 (v0.741) : un compte sans fiche salarié ni équipe (ex. « Lecture seule ») voyait dans l'appli PLANNING « aucune
  // fiche salarié » sur chaque onglet. On lui dit que cette appli n'est pas dans son accès et laquelle est la sienne.
  if (storeApp?.code === "planning" && ctx && s && !hasPermission(ctx, "team.view")) {
    const employee = self ? !!(await myEmployee(ctx).catch(logged("mon-planning", null))) : false;
    const mine = storeAppsForAccess((p) => hasPermission(ctx, p), employee);
    if (!mine.some((a) => a.code === "planning")) {
      const admins = await accessAdmins(ctx).catch(logged("mon-planning", []));
      const who = admins.length ? admins.join(", ") : "un administrateur de votre organisation";
      return (
        <main className="grid min-h-dvh place-items-center bg-canvas px-4 pb-[env(safe-area-inset-bottom)] pt-[var(--encoche-haut,env(safe-area-inset-top))]">
          <div className="w-full max-w-md">
            <CompanySwitch orgs={s.orgs} current={ctx.organizationId} />
            <AppNotIncluded app={storeApp} mine={mine} ua={ua} account={s.user} who={who} />
          </div>
        </main>
      );
    }
  }
  // Cloche (audit 360°, chantier 16) : un compte « Mon planning » seul recevait des notifications sans pouvoir les lire.
  const bell = ctx ? <NotificationBell initial={notes} href="/mon-planning/notifications" /> : null;
  // Heure de préparation de la page, gardée avec la copie lue sans réseau.
  const savedAt = new Date()
    .toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      // Les secondes ne s'affichent pas : relue dans la même minute, la page passait encore pour la copie gardée (tour 263).
      second: "2-digit",
    })
    .replace(" ", " à ");
  const logout = (
    <form action={logoutAction} data-deconnexion>
      <InstalledAppField />
      <button
        type="submit"
        className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-btn px-3 text-xs font-medium text-muted hover:bg-surface hover:text-fg"
        aria-label="Se déconnecter"
      >
        <LogOut className="h-4 w-4" aria-hidden />
        {/* Très grand texte ou téléphone de moins de 376 px : l'icône seule, sinon le bouton sortait de l'écran. */}
        {/* Cachée d'origine : un Chrome d'avant 2022 ne lit pas cette règle et le bouton sortait de l'écran (tour 221). */}
        <span className="hidden @min-[21.5rem]:inline md:inline">Déconnexion</span>
      </button>
    </form>
  );
  // Gris, orange, vert et rouge plus foncés que dans ALTAIR : lu debout, en plein soleil ou en cuisine, chaque texte atteint 7 pour 1 (tour 207).
  return (
    <>
      <AppareilAncien ua={ua} />
      <div className="min-h-dvh bg-canvas [--danger:#932b07] [--success:#134d2d] [--text-muted:#434b5c] [--warning:#6e4100] md:flex">
        <ManifestSync prefix="/mon-planning" />
        {/* Tablette et ordinateur : menu à gauche. Il défile sur un téléphone tourné : Déconnexion sortait de l'écran. */}
        <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-56 md:shrink-0 md:flex-col md:overflow-y-auto md:border-r md:border-border md:bg-bg md:px-3 md:pb-5 md:pt-[max(var(--encoche-haut,env(safe-area-inset-top)),1.25rem)] lg:w-60">
          <div className="mb-6 flex items-center gap-2 px-2">
            <AltairMark className="h-8 w-8" title="ALTAIR" />
            <span className="whitespace-nowrap font-display text-base font-bold tracking-[-0.01em] text-fg">
              Mon espace
            </span>
            <span className="-mr-2 ml-auto">{bell}</span>
          </div>
          <MyAppTabs variant="rail" toSign={toSign} otherTools={other} showPointer={showPointer} />
          <div className="mt-auto">
            {self && (
              <MyHelpLink className="flex h-11 items-center gap-1.5 rounded-btn px-3 text-xs font-medium text-muted hover:bg-surface hover:text-fg">
                <CircleHelp className="h-4 w-4" aria-hidden />
                Aide
              </MyHelpLink>
            )}
            {logout}
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          {/* Téléphone : bandeau en haut, onglets en bas. */}
          <header className="@container sticky top-0 z-20 flex h-[calc(3.5rem+var(--encoche-haut,env(safe-area-inset-top)))] items-center gap-2.5 border-b border-border bg-bg/90 px-4 pt-[var(--encoche-haut,env(safe-area-inset-top))] backdrop-blur md:hidden">
            {/* Petit téléphone ou très grand texte : la cloche, l'aide et la déconnexion restent à l'écran, le nom puis le logo laissent la place. */}
            <AltairMark className="h-7 w-7 shrink-0 @max-[12rem]:hidden" title="ALTAIR" />
            <span className="whitespace-nowrap font-display text-body font-bold tracking-[-0.01em] text-fg @max-[17rem]:hidden">
              Mon espace
            </span>
            <div className="ml-auto flex shrink-0 items-center">
              {bell}
              {self && (
                <MyHelpLink
                  label="Aide"
                  className="grid h-11 w-11 place-items-center rounded-full text-muted hover:text-fg"
                >
                  <CircleHelp className="h-5 w-5" aria-hidden />
                </MyHelpLink>
              )}
              {logout}
            </div>
          </header>
          {await EspacePrincipal({ self, ctx, s, savedAt, storeApp, ownPassword, children })}
        </div>
        <MyAppTabs variant="bar" toSign={toSign} otherTools={other} showPointer={showPointer} />
      </div>
    </>
  );
}
