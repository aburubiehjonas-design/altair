import { FormPending } from "@/components/ui/form-pending";
import { serviceDay } from "@/lib/haccp/service-time";
import "../application.css";
import Link from "next/link";
import { closureDate } from "@/lib/services/account/account-closure";
import { FlaskConical, LifeBuoy, LogOut } from "lucide-react";
import { BillingBanner } from "@/components/shell/billing-banner";
import { currentBilling, requestPath, requestPathAndSearch, requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { storeAppTabs } from "@/lib/pwa/store-tabs";
import { unreadNotificationCount } from "@/lib/services/core/feedback";
import { logged } from "@/lib/fallback";
import { CURRENT_RELEASE } from "@/lib/releases";
import { TabBar } from "@/components/shell/tab-bar";
import { ActiveSidebar } from "./active-sidebar";
import { seenRelease } from "@/lib/services/account/account";
import { requestDashboardLayout, requestMyEmployee } from "./request-cache";
import { navigationFor } from "@/lib/shell/navigation";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { categoriesFor } from "@/lib/shell/categories";
import { MODULES, isModuleStarted } from "@/lib/modules/registry";
import { CategoryBar } from "@/components/shell/category-bar";
import { SideTools } from "@/components/shell/side-tools";
import { AltairMark } from "@/components/brand/logo";
import { viewOf } from "@/lib/modules/packs";
import { quickActionsFor } from "@/lib/shell/quick-actions";
import { annonceErreursLueAction, switchOrganizationAction } from "./actions";
import { annonceErreursUtile, COOKIE_ANNONCE_ERREURS, SUIVI_ERREURS_DEBUT_LABEL } from "@/lib/site/legal";
import { OrgSwitcher } from "@/components/shell/org-switcher";
import { organizationSwitchGroups } from "./switch-groups";
import { logoutAction } from "../login/actions";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { OperatorBar } from "../tablette/operator-bar";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { EnvoiEnAttente } from "@/components/haccp/envoi-en-attente";
import { HaccpWhoBar, HaccpWhoGate } from "../tablette/haccp-who-bar";
import { haccpPeople } from "@/lib/services/account/tablets";
import { Fragment, Suspense } from "react";
import {
  BackCloses,
  FocusOnScreen,
  FloatingDetails,
  KeepAwake,
  KeepFolds,
  RestaurantWatch,
  SearchOnTop,
  SessionWatch,
  ShowReply,
  AncreAuClavier,
  AssistanceTimeLeft,
  KeepSearch,
} from "@/components/shell/plus-tard";
import { KeepInput } from "@/components/shell/keep-input";
import { KeepScroll } from "@/components/shell/keep-scroll";
import { NavProgress } from "@/components/shell/nav-progress";
import { headers, cookies } from "next/headers";
import { peutDemander } from "@/lib/ialtair/droits";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { listEstablishments } from "@/lib/services/account/structure";
import { ESTABLISHMENT_COOKIE, rememberedEstablishment } from "@/lib/web/establishment-choice";
import { RestaurantSwitcher, type RestaurantGroup } from "@/components/shell/restaurant-switcher";
import { Breadcrumbs } from "@/components/shell/breadcrumbs";
import { NavCategoriesProvider } from "@/components/shell/crumb-trail";
import {
  DayWatch,
  AppPushBridge,
  DeviceLogout,
  KeptPunches,
  PullToRefresh,
  StoreAppFiles,
  TabletTabs,
  StoreAppLinkGuard,
} from "@/components/shell/store-app-only";
import { StoreAppUpdate } from "@/components/shell/store-app-update";
import { RefusalNotice } from "@/components/shell/refusal-notice";
import { BehindGate } from "../tablette/behind-gate";
import { REFUSAL_COOKIE, REFUS_PRENOM } from "@/lib/actions/refusal";
import { NotificationBell } from "@/components/notifications/bell";
import { WebPushKeep } from "@/components/notifications/web-push-keep";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { ScrollRegions } from "@/components/shell/scroll-regions";
import { AccountMenu } from "@/components/shell/account-menu";
import { IdeaLink } from "@/components/shell/idea-link";
import { MY_HELP } from "@/components/help/open";
import { HelpTrigger, PageHelp } from "@/components/help/page-help";
import { QuickSearch } from "@/components/shell/quick-search";
import { initiales } from "@/lib/format/initiales";
import { switchRestaurantAction } from "./restaurant-actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage(undefined, { arret: true });
  const refusal = (await cookies()).get(REFUSAL_COOKIE)?.value ?? null;
  const chosenRestaurant = (await cookies()).get(ESTABLISHMENT_COOKIE)?.value ?? "all";
  // Tablette ou téléphone appairé (HACCP ou Achats) : son module seul, sans menu ni compte.
  if (s.tablet) {
    // Après minuit, l'équipe du soir est encore là : ses prénoms restent en premier jusqu'à 4 h (tour 21).
    const people = s.tablet.device.mode === "haccp" ? await haccpPeople(s.tablet, serviceDay(new Date())) : [];
    // Tour 60 : prénom touché avant la fin du chargement, la page revenait sans le lot ni les dates demandés.
    const back = await requestPathAndSearch();
    // HX-10 (v0.618.2) : prénom obligatoire sur la tablette HACCP dès que l'établissement a des salariés.
    const needPerson = people.length > 0 && !s.tablet.operator?.employeeId;
    // Tour 14 : l'écran qui attend un prénom dit aussi ce qui est en retard.
    const late = needPerson
      ? await haccpNow(s.ctx, s.tablet.device.establishmentId).then(
          (n) => n.late,
          (e) => {
            console.error("[haccp] retards de l'écran d'attente", e);
            return 0;
          },
        )
      : 0;
    return (
      <div className="min-h-dvh" data-tablet={s.tablet.device.mode}>
        {/* Hauteur + encoche (iPhone, applications des stores) : le bandeau reste entier sous l'heure et la batterie (v0.364). */}
        <header
          // HACCP : l'en-tête défile avec la page, seul le bandeau des prénoms reste collé en haut (haccp-who-bar.tsx).
          className={`brand-stripe ${s.tablet.device.mode === "haccp" ? "relative" : "sticky top-0"} z-20 flex h-[calc(4rem+env(safe-area-inset-top))] items-center gap-3 border-b border-border bg-bg/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur lg:px-8`}
        >
          <AltairMark className="h-8 w-8 shrink-0" title="ALTAIR" />
          <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
            {s.tablet.device.mode === "achats" ? "Achats" : "HACCP"}
          </span>
          <span className="ml-auto" />
          {/* Audit 360° (chantier 17) : la cuisine a aussi l'aide de sa page, sans quitter la tablette. */}
          {!needPerson && <HelpTrigger variant="icon" tablet />}
          <div className="hidden min-w-0 sm:block">
            <OperatorBar
              name={s.tablet.operator?.name ?? s.user.displayName}
              establishment={s.tablet.device.establishmentName}
            />
          </div>
          <DeviceLogout
            mode={s.tablet.device.mode}
            deviceName={s.tablet.device.name}
            establishment={s.tablet.device.establishmentName}
            moduleLabel={
              s.tablet.device.mode === "achats" ? "Achats" : s.tablet.device.mode === "haccp" ? "HACCP" : "la pointeuse"
            }
          />
        </header>
        {people.length > 0 && !needPerson && (
          <HaccpWhoBar people={people} current={s.tablet.operator?.employeeId ?? null} back={back} />
        )}
        <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 lg:px-8">
          <Suspense fallback={null}>
            {/* Tour 9 : un envoi refusé vidait les formulaires de la tablette ; la saisie y revient comme au téléphone. Elle est
                rangée au nom de l'appareil, pas de la personne : elle revient aussi quand le prénom a expiré entre-temps. */}
            <KeepInput
              owner={`tablette:${s.tablet.device.id}`}
              prenom={people.length > 0 ? (s.tablet.operator?.employeeId ?? null) : undefined}
              prenomRefuse={!!refusal?.endsWith(REFUS_PRENOM)}
            />
            {/* Tour 71 : les mêmes veilleurs que sur un compte. Sans eux, « retour » quittait la page avec la fiche ouverte. */}
            <KeepSearch />
            <KeepFolds />
            <ShowReply />
            <SearchOnTop />
            <FocusOnScreen />
            <BackCloses />
            <KeepScroll />
            <AncreAuClavier />
            <FloatingDetails />
            <ScrollRegions />
            <KeepAwake />
            <DayWatch />
            <NavProgress />
          </Suspense>
          {/* AP2-13 (v0.741) : la tablette ou la borne appairée dans une appli des stores voit aussi « Mettez à jour ». */}
          <StoreAppUpdate />
          {/* Tour 71 : la tablette n'avait aucun moyen d'actualiser sa page, l'appli des stores n'a pas de bouton pour cela. */}
          {storeAppFromUserAgent((await headers()).get("user-agent")) && <PullToRefresh />}
          <StoreAppFiles />
          <RefusalNotice name={REFUSAL_COOKIE} value={refusal} />
          {/* AP2-11 (v0.776) : la tablette HACCP de l'appli des stores reçoit les alertes de sonde hors plage. */}
          {s.tablet.device.mode === "haccp" &&
            storeAppFromUserAgent((await headers()).get("user-agent"))?.code === "haccp" && <AppPushBridge tablette />}
          {needPerson && (
            <>
              <div className="mx-auto max-w-2xl">
                <EnvoiEnAttente />
              </div>
              <HaccpWhoGate people={people} back={back} late={late} />
            </>
          )}
          {s.tablet.device.mode === "haccp" && people.length === 0 && (
            <p
              className="mb-4 rounded-2xl border border-warning/30 bg-warning/8 px-4 py-3 text-sm font-medium"
              data-haccp-sans-equipe
            >
              Aucun prénom enregistré&nbsp;: vos saisies ne disent pas qui les a faites. Le responsable ajoute
              l&apos;équipe dans Personnel et hygiène.
            </p>
          )}
          <BehindGate closed={needPerson}>{children}</BehindGate>
        </main>
        {s.tablet.device.mode === "achats" ? (
          <TabBar tabs={[]} purchasing={{ inventory: true, recipes: true, tablet: true }} />
        ) : (
          <TabletTabs />
        )}
        <PageHelp tablet />
      </div>
    );
  }
  const limited = !hasPermission(s.ctx, "dashboard.view");
  // Audit vitesse du 21/12 : les lectures de l'en-tête partent ensemble (avant, le bouton « Restaurant » et le sélecteur
  // de société attendaient la fin des quatre premières, soit trois allers-retours de base au lieu d'un).
  const [notes, seen, me, layout, restaurants, switchGroups, billing] = await Promise.all([
    // Accessoires de l'en-tête : en panne, chacun s'efface et la page s'ouvre quand même (audit 360°, chantier 08, tour 31).
    unreadNotificationCount(s.ctx).catch(logged("en-tete-cloche", 0)),
    seenRelease(s.ctx.userId).catch(logged("en-tete-nouveautes", CURRENT_RELEASE.version)),
    hasPermission(s.ctx, "self.view") ? requestMyEmployee(s.ctx).catch(logged("en-tete-salarie", null)) : null,
    limited ? null : requestDashboardLayout(s.ctx).catch(logged("en-tete-menu", null)),
    // Un seul choix du restaurant (UX-10, lot 2c) : le bouton « Restaurant » est aussi dans l'en-tête du site.
    restaurantChoices(s),
    // Sélecteur sous le logo : ses sociétés ; équipe ALTAIR (v0.307), aussi les restaurants clients (tous pour le
    // super-administrateur, ceux confiés pour un pôle), y compris pendant une assistance pour passer de l'un à l'autre.
    organizationSwitchGroups(s).catch(logged("en-tete-societes", [])),
    currentBilling().catch(logged("en-tete-abonnement", null)),
  ]);
  // Menu et onglets calculés depuis les droits réels (MET-001/002, UX-004) : aucun lien vers « Accès refusé ».
  const nav = navigationFor(s.ctx, {
    hasEmployee: !!me,
    preset: layout?.saved ? layout.preset : null,
    view: viewOf(s.org),
    centralPurchasing: isCentralPurchasing(s.user),
  });
  // Compte ALTAIR du fondateur (société de test, audit admin v0.525) : ni pages de restaurant ni suivi des clients, seulement
  // Réglages, et aucun raccourci de restaurant (Résultat, Stock…) dans la barre du bas ; l'administration passe par « Admin ALTAIR » sous le logo, l'aide à un restaurant par « Se connecter ».
  const platformConsole = s.org.isTest && s.user.platformAdmin;
  const allCategories = categoriesFor(
    nav.personal,
    nav.modules,
    (slug) => {
      const m = MODULES.find((x) => x.slug === slug);
      return !m || isModuleStarted(m);
    },
    {
      centralPurchasing: isCentralPurchasing(s.user),
      platformConsole,
      purchasingManage: hasPermission(s.ctx, "purchases.manage"),
      maintenance: hasPermission(s.ctx, "maintenance.view"),
      reglages: {
        members: hasPermission(s.ctx, "members.manage"),
        journal: hasPermission(s.ctx, "audit.view"),
        console: platformConsole,
        billing: !!billing && hasPermission(s.ctx, "structure.manage"),
      },
    },
  );
  // Application des stores (v0.333, « ALTAIR - HACCP »…) : seulement les pages de son module, et le bouton « Restaurant ».
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  const categories = storeApp
    ? allCategories
        .map((c) => {
          const entries = c.entries.filter((e) => storeAppAllows(storeApp, e.href));
          return { ...c, entries, href: entries[0]?.href ?? c.href };
        })
        .filter((c) => c.entries.length)
    : allCategories;
  // Barre du bas d'une application des stores (v0.365) : les écrans de son module seulement, selon les droits ; avant, la
  // barre de l'ordinateur filtrée ne laissait souvent que « Menu ».
  const tabs = storeApp
    ? (storeAppTabs(storeApp.code, (p) => hasPermission(s.ctx, p), !!me) ??
      nav.tabs.filter((h) => storeAppAllows(storeApp, h)))
    : nav.tabs;
  const tools = (
    <SideTools
      search={nav.search}
      unread={notes}
      version={CURRENT_RELEASE.version}
      seenRelease={seen}
      platformAdmin={s.user.platformAdmin}
      before={
        <>
          <OrgSwitcher
            action={switchOrganizationAction}
            current={s.org.id}
            groups={switchGroups}
            back={await requestPath()}
          />
          {s.org.isTest && (
            <p
              className="nav-extra mb-1 ml-1 inline-flex w-fit items-center rounded-full bg-info/15 px-2 py-0.5 text-xs font-semibold text-info"
              title="Société qui exploite ALTAIR : ce n'est pas un restaurant client."
            >
              Compte ALTAIR
            </p>
          )}
        </>
      }
    />
  );
  // Nouveau prestataire annoncé au propriétaire 30 jours avant (contrat de sous-traitance) ; disparaît seul à la date.
  const annonceErreurs =
    s.ctx.role === "owner" &&
    !s.assistance &&
    annonceErreursUtile(s.org.createdAt, new Date()) &&
    !(await cookies()).has(COOKIE_ANNONCE_ERREURS);
  const planningOnly = isPlanningOnly(s.ctx);
  // Compte : la pastille seule, en haut à droite (demande du porteur, 05/12/2026) ; elle ouvre le menu du compte (UX-29).
  const account = (
    <div className="flex shrink-0 items-center gap-0.5">
      {/* Recherche discrète (UX-05, accord du porteur 15/12/2026) : loupe + Ctrl K, pages et fiches selon les droits ; rien pour un salarié ni dans une application des stores. */}
      {!storeApp && nav.search && <QuickSearch categories={categories} userId={s.user.id} />}
      <IdeaLink assistant={!planningOnly && !s.tablet && peutDemander(s.ctx)} />
      {!planningOnly && <HelpTrigger variant="icon" />}
      {/* Application Commande des stores : pas de cloche en haut à droite (demande du porteur, 12/12/2026, v0.381). */}
      {/* Compte « Mon planning » seul (audit des applis AP-09) : les notifications le renverraient à son pointage. */}
      {storeApp?.code !== "commande" && !planningOnly && <NotificationBell initial={notes} />}
      <AccountMenu
        initials={initiales(s.user.displayName)}
        photo={photoUrl(s.user.id, s.user.photoAt)}
        name={s.user.displayName}
        role={ROLE_LABEL[s.ctx.role]}
        pagesOpen={!planningOnly}
        logout={
          <form action={logoutAction}>
            <InstalledAppField />
            <button
              type="submit"
              role="menuitem"
              data-header-logout
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-danger hover:bg-danger/10"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              Se déconnecter
            </button>
          </form>
        }
      />
    </div>
  );
  // Bas du menu (tiroir du téléphone) : qui est connecté et « Se déconnecter » en toutes
  // lettres, toujours au même endroit dans chaque application (demande du porteur, 12/12/2026). Téléphone et tablette
  // seulement (v0.372) : à l'ordinateur, la déconnexion reste en haut à droite.
  const drawerAccount = (
    <div className="flex min-w-0 items-center gap-2 lg:hidden">
      <Link
        href="/profil"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-1 py-1 hover:bg-surface/70"
        title="Mon compte"
      >
        <Avatar
          initials={initiales(s.user.displayName)}
          photo={photoUrl(s.user.id, s.user.photoAt)}
          className="h-8 w-8 font-display text-xs"
        />
        <span className="nav-label min-w-0">
          <span className="block truncate text-meta font-semibold text-fg">{s.user.displayName}</span>
          <span className="block truncate text-xs text-muted">{ROLE_LABEL[s.ctx.role]}</span>
        </span>
      </Link>
      <form action={logoutAction} className="shrink-0">
        <InstalledAppField />
        <button
          type="submit"
          data-drawer-logout
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted hover:text-fg"
          aria-label="Se déconnecter"
          title="Se déconnecter"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          <span className="nav-label">Se déconnecter</span>
        </button>
      </form>
    </div>
  );
  return (
    <div className="app-grid min-h-dvh bg-bg lg:grid" data-store-app={storeApp?.code}>
      {/* Lien d'évitement (audit A11Y-02) : premier arrêt du clavier, comme sur le site public. */}
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-full focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-fg focus:shadow-float"
      >
        Aller au contenu
      </a>
      {/* La case qui ouvre le menu, le menu et son voile dans une seule zone de page : la case seule restait hors de toute zone
          pour un lecteur d'écran (C08-017, C21-017). « contents » : la zone ne prend aucune place dans la grille. */}
      <aside className="contents" aria-label="Menu" data-tiroir>
        <input type="checkbox" id="nav-toggle" className="peer sr-only" aria-label="Afficher le menu de navigation" />
        <div className="print:hidden fixed inset-y-0 left-0 z-40 w-[min(300px,88vw)] -translate-x-full overflow-hidden bg-bg transition-transform peer-checked:shadow-float duration-300 ease-soft peer-checked:translate-x-0 lg:sticky lg:top-0 lg:h-dvh lg:w-auto lg:translate-x-0 lg:shadow-none">
          <ActiveSidebar categories={categories} tools={tools} account={drawerAccount} />
        </div>
        <label
          htmlFor="nav-toggle"
          className="fixed inset-0 z-30 hidden bg-fg/40 backdrop-blur-[2px] peer-checked:block lg:hidden"
          aria-hidden
        />
      </aside>
      {/* Colonne du contenu à pleine hauteur (v0.684.0) : sur téléphone, le fond du contenu s'arrêtait sous la dernière carte
          et laissait voir le gris du cadre en bas de l'écran. */}
      <div className="flex min-h-dvh min-w-0 flex-col">
        {/* Assistance de l'administrateur ALTAIR (connecté sur le compte du client) : toujours visible, « Quitter » ramène à la console. */}
        {s.assistance && (
          <div
            role="status"
            data-assistance
            className="print:hidden flex items-center justify-center gap-3 bg-accent px-4 py-1.5 text-xs font-medium text-white"
          >
            <LifeBuoy className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              Assistance · {s.org.name} · {s.user.displayName}
            </span>
            <AssistanceTimeLeft expiresAt={s.assistance.expiresAt.toISOString()} />
            <form action={logoutAction}>
              <InstalledAppField />
              <button
                type="submit"
                className="rounded-full bg-white px-3 py-0.5 text-xs font-semibold text-accent hover:bg-white/90"
              >
                Quitter
              </button>
            </form>
          </div>
        )}
        {/* Fermeture demandée par le propriétaire (AUTONOMIE-004) : rappel visible, annulable jusqu'au jour J. */}
        {s.org.closureRequestedAt && s.ctx?.role === "owner" && (
          <div
            role="status"
            data-closure-banner
            className="print:hidden flex items-center justify-center gap-2 bg-danger/10 px-4 py-1.5 text-center text-xs font-medium text-danger"
          >
            <span>
              Fermeture du compte le{" "}
              {closureDate(s.org.closureRequestedAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.{" "}
              <Link href="/administration/fermer" className="underline underline-offset-2">
                Annuler
              </Link>
            </span>
          </div>
        )}
        {/* Offre payante : fin proche de la période gratuite ou paiement refusé. Jamais dans une application des stores. */}
        {!storeApp && s.ctx.role === "owner" && billing && <BillingBanner state={billing} />}
        {annonceErreurs && (
          <div
            role="status"
            data-annonce-erreurs
            className="print:hidden flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-info/10 px-4 py-1.5 text-center text-xs font-medium text-fg min-[20rem]:max-sm:flex-nowrap max-sm:justify-between max-sm:text-left"
          >
            <span>
              À partir du {SUIVI_ERREURS_DEBUT_LABEL}, le détail technique des pannes sera envoyé à Sentry (Allemagne),
              sans compte ni restaurant.{" "}
              <Link href="/sous-traitance" className="underline underline-offset-2">
                En savoir plus
              </Link>
            </span>
            <form action={annonceErreursLueAction} className="shrink-0">
              <FormPending />
              <button
                type="submit"
                className="inline-flex min-h-6 shrink-0 items-center rounded-full border border-border bg-surface px-3 py-0.5 text-xs font-semibold pointer-coarse:min-h-11"
              >
                Compris
              </button>
            </form>
          </div>
        )}
        {s.org.isDemo && (
          <div
            role="status"
            className="print:hidden flex items-center justify-center gap-2 bg-demo/10 px-4 py-1.5 text-center text-xs font-medium text-demo"
          >
            <FlaskConical className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden />
            <span>
              ENVIRONNEMENT DE DÉMONSTRATION — données fictives isolées de vos vraies données ; certains comptes y sont
              affichés comme reliés, d&apos;autres non. Rien n&apos;est envoyé à l&apos;extérieur.
            </span>
          </div>
        )}
        {/* RG-08 (audit Réglages, 16/12/2026) : plus de bandeau de double authentification pour les clients (aucune 2FA depuis le 04/12/2026 ; seul le compte administrateur ALTAIR garde son code). */}
        {/* En-tête : les catégories, et la pastille du compte à droite (les outils sont sous le logo, à gauche). */}
        {/* Encoche de l'iPhone (applications des stores, icône installée) : le bandeau descend sous l'heure, sinon la
            déconnexion et le profil étaient cachés derrière la barre d'état (v0.364).
            Petit téléphone et texte de l'iPhone au maximum (160 %) : le logo laisse sa place, sinon le compte sortait de
            l'écran et élargissait toute la page (l'accueil reste dans la barre du bas). */}
        <header className="@container brand-stripe print:hidden sticky couche:max-lg:relative top-0 z-20 flex h-[calc(4rem+env(safe-area-inset-top))] items-center gap-2 bg-bg/90 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl lg:h-[60px] lg:px-6">
          <Link
            href="/"
            className={`-m-1.5 shrink-0 p-1.5 @max-[12rem]:hidden lg:hidden ${storeApp ? "hidden sm:block" : ""}`}
            aria-label="ALTAIR, accueil"
          >
            <AltairMark className="h-8 w-8" title="" />
          </Link>
          {storeApp ? (
            // Audit applis 23/12 (v0.839) : à 320 px (iPhone SE) ou en grand texte, pastille + sélecteur (6,5 rem mini)
            // passaient sous le logo IA.LTAIR. La pastille se masque quand la zone fait moins de 11 rem (requête de conteneur,
            // donc aussi en grand texte ; l'appli se reconnaît à son icône) et le sélecteur ne dépasse plus la zone.
            <div className="@container flex min-w-0 flex-1 items-center gap-2">
              <span
                className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white @max-[11rem]:hidden"
                style={{ background: storeApp.color }}
                data-store-app={storeApp.code}
              >
                {storeApp.shortName}
              </span>
              {restaurants && (
                <RestaurantSwitcher
                  action={switchRestaurantAction}
                  current={restaurants.current}
                  groups={restaurants.groups}
                  back={await requestPath()}
                />
              )}
            </div>
          ) : (
            <div className="flex min-w-0 flex-1">
              <CategoryBar categories={categories} />
            </div>
          )}
          {!storeApp && restaurants && (
            <RestaurantSwitcher
              compact
              action={switchRestaurantAction}
              current={restaurants.current}
              groups={restaurants.groups}
              back={await requestPath()}
            />
          )}
          {account}
        </header>
        <div className="flex flex-1 flex-col bg-canvas lg:rounded-tl-sheet lg:border-l lg:border-t lg:border-border">
          {/* Barre du panier affichée : place gardée au bout de la page, sinon elle couvrait le lien d'aide. */}
          <main
            id="contenu"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 outline-none max-lg:has-[[data-cart-banner]]:pb-32 lg:px-8 lg:py-7"
          >
            <Suspense fallback={null}>
              <DayWatch />
              <KeepSearch />
              <KeepFolds />
              <ShowReply />
              <SearchOnTop />
              <FocusOnScreen />
              <BackCloses />
              <KeepInput owner={`${s.user.id}:${s.org.id}`} />
              {/* Applis des stores : session de 30 à 90 jours, et pas d'onglet à côté pour se reconnecter. */}
              {!storeApp && <SessionWatch owner={`${s.user.id}:${s.org.id}`} />}
              {!storeApp && <RestaurantWatch owner={`${s.user.id}:${s.org.id}`} chosen={chosenRestaurant} />}
              <KeepScroll />
              <AncreAuClavier />
              <FloatingDetails />
              <ScrollRegions />
              <NavProgress />
            </Suspense>
            {storeApp && <StoreAppUpdate />}
            {storeApp && <PullToRefresh />}
            {/* Assistance : ce téléphone est celui de l'équipe ALTAIR, il ne s'abonne pas aux alertes du client (C13-042). */}
            {storeApp && !s.assistance && <AppPushBridge />}
            {(storeApp?.code === "planning" || storeApp?.code === "pointeuse") &&
              !s.assistance &&
              hasPermission(s.ctx, "self.view") && <KeptPunches userId={s.user.id} orgId={s.org.id} />}
            {!storeApp && !s.assistance && <WebPushKeep userId={s.user.id} orgId={s.org.id} />}
            {storeApp && <StoreAppLinkGuard code={storeApp.code} />}
            {storeApp && <StoreAppFiles />}
            <RefusalNotice name={REFUSAL_COOKIE} value={refusal} />
            <NavCategoriesProvider value={categories}>
              <Breadcrumbs />
              {/* Autre restaurant (ou société) choisi en haut : la page repart de zéro. Un texte commencé pour le premier restait
                  à l'écran du second et s'y enregistrait (audit 360°, C07-130). */}
              <Fragment key={`${s.org.id}:${chosenRestaurant}`}>{children}</Fragment>
            </NavCategoriesProvider>
            {/* Audit 360° (chantier 17) : au téléphone, l'en-tête est plein ; l'aide de la page est au bout de la page. */}
            {!planningOnly && (
              <div className="mt-8 flex justify-center print:hidden sm:hidden">
                <HelpTrigger variant="line" />
              </div>
            )}
            {/* Tour 37 : le salarié qui pointe dans l'application POINTEUSE n'avait aucune aide sur son seul écran. */}
            {planningOnly && <HelpTrigger variant="line" mine />}
          </main>
          {/* Jamais de numéro de version en bas des pages (demande de Jonas, v0.508) : il reste seulement dans le menu « Nouveautés » du super-admin. */}
          <div aria-hidden className="print:hidden pb-[calc(var(--tabbar-h)+3.5rem)]" />
        </div>
      </div>
      <PageHelp all={planningOnly ? (storeApp?.code === "pointeuse" ? null : MY_HELP) : undefined} />
      {platformConsole ? (
        <TabBar tabs={[]} />
      ) : (
        <TabBar
          tabs={tabs}
          purchasing={
            hasPermission(s.ctx, "purchases.view")
              ? { inventory: hasPermission(s.ctx, "stock.view"), recipes: hasPermission(s.ctx, "recipes.view") }
              : null
          }
          rh={!storeApp && hasPermission(s.ctx, "team.view") ? { clock: hasPermission(s.ctx, "clock.view") } : null}
          finance={
            !storeApp && hasPermission(s.ctx, "finance.view") ? { bank: hasPermission(s.ctx, "bank.view") } : null
          }
          reglages={
            !storeApp
              ? {
                  admin: hasPermission(s.ctx, "structure.view"),
                  members: hasPermission(s.ctx, "members.manage"),
                  journal: hasPermission(s.ctx, "audit.view"),
                }
              : null
          }
          haccpRecord={!storeApp ? hasPermission(s.ctx, "haccp.record") : null}
          categories={storeApp ? [] : categories}
          home={!storeApp && !limited ? "/" : null}
          actions={!storeApp && !limited ? quickActionsFor(s.ctx, viewOf(s.org)) : []}
        />
      )}
    </div>
  );
}

/**
 * Choix du bouton « Restaurant » (v0.333) : les établissements de la société en cours (et « Tous » s'il y en a plusieurs),
 * puis les autres sociétés du compte. Rien à choisir (un seul restaurant) : pas de bouton.
 */
async function restaurantChoices(
  s: Awaited<ReturnType<typeof requirePage>>,
): Promise<{ current: string; groups: RestaurantGroup[] } | null> {
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const others = s.orgs.filter((o) => o.id !== s.org.id);
  if (ests.length < 2 && !others.length) return null;
  // Choix retenu ; le restaurant de la page (« ?e= », UX-10) passe devant dans `RestaurantSwitcher`, qui suit l'adresse.
  const ids = ests.map((e) => e.id);
  const remembered = rememberedEstablishment((await cookies()).get(ESTABLISHMENT_COOKIE)?.value, ids);
  const groups: RestaurantGroup[] = [
    {
      label: s.org.name,
      options: [
        // « Tous » (audit ACHATS-002) : le bouton reste lisible sur un téléphone étroit.
        ...(ests.length > 1 ? [{ value: "e:all", label: "Tous" }] : []),
        ...ests.map((e) => ({ value: `e:${e.id}`, label: e.name })),
      ],
    },
  ];
  if (others.length)
    groups.push({ label: "Autres sociétés", options: others.map((o) => ({ value: `o:${o.id}`, label: o.name })) });
  const current = remembered
    ? `e:${remembered}`
    : ests.length > 1
      ? "e:all"
      : ests[0]
        ? `e:${ests[0].id}`
        : `o:${s.org.id}`;
  return { current, groups: groups.filter((g) => g.options.length) };
}
