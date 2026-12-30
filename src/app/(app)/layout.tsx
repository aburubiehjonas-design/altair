import { EquipeSansReseau } from "@/components/pwa/equipe-sans-reseau";
import { dansLeDelai } from "@/lib/delai";
import { prevoirEveil } from "@/lib/ialtair/eveil-prevu";
import "../application.css";
import { currentBilling, requestPath, requirePage } from "@/lib/auth/session";
import { droitManquant } from "@/lib/auth/droits-des-pages";
import { hasPermission } from "@/lib/auth/permissions";
import { unreadNotificationCount } from "@/lib/services/core/feedback";
import { logged } from "@/lib/fallback";
import { CURRENT_RELEASE } from "@/lib/releases";
import { UnifiedTabBar } from "@/components/shell/unified-tab-bar";
import { ActiveSidebar } from "./active-sidebar";
import { seenRelease } from "@/lib/services/account/account";
import { requestDashboardLayout, requestMyEmployee } from "./request-cache";
import { viewOf } from "@/lib/modules/packs";
import { quickActionsFor } from "@/lib/shell/quick-actions";
import { annonceErreursUtile, COOKIE_ANNONCE_ERREURS } from "@/lib/site/legal";
import { organizationSwitchGroups } from "./switch-groups";
import { Fragment, Suspense } from "react";
import {
  BackCloses,
  FocusOnScreen,
  FloatingDetails,
  KeepFolds,
  RestaurantWatch,
  SearchOnTop,
  SessionWatch,
  ShowReply,
  AncreAuClavier,
  KeepSearch,
} from "@/components/shell/plus-tard";
import { KeepInput } from "@/components/shell/keep-input";
import { KeepScroll } from "@/components/shell/keep-scroll";
import { LienHorsAcces } from "@/components/shell/lien-hors-acces";
import { NavProgress } from "@/components/shell/nav-progress";
import { headers, cookies } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { ESTABLISHMENT_COOKIE } from "@/lib/web/establishment-choice";
import { Breadcrumbs } from "@/components/shell/breadcrumbs";
import { NavCategoriesProvider } from "@/components/shell/crumb-trail";
import {
  DayWatch,
  AppPushBridge,
  KeptPunches,
  PullToRefresh,
  StoreAppFiles,
  StoreAppLinkGuard,
  TabBar,
} from "@/components/shell/store-app-only";
import { StoreAppUpdate } from "@/components/shell/store-app-update";
import { RefusalNotice } from "@/components/shell/refusal-notice";
import { REFUSAL_COOKIE } from "@/lib/actions/refusal";
import { WebPushKeep } from "@/components/notifications/web-push-keep";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { ScrollRegions } from "@/components/shell/scroll-regions";
import { MY_HELP } from "@/components/help/open";
import { HelpTrigger, PageHelp } from "@/components/help/page-help";
import { Bandeaux } from "./cadre-bandeaux";
import { CompteDuTiroir, CompteEnTete, OutilsDuMenu } from "./cadre-compte";
import { EnTete } from "./cadre-en-tete";
import { menuDeLaPage } from "./cadre-menu";
import { avisLienHorsAcces, restaurantChoices } from "./cadre-restaurants";
import { cadreTablette } from "./cadre-tablette";

/** Barre du bas sur téléphone. */
function BarreDuBas({
  tabs,
  s,
  storeApp,
  categories,
}: {
  tabs: string[];
  s: Awaited<ReturnType<typeof requirePage>>;
  storeApp: Awaited<ReturnType<typeof storeAppFromUserAgent>>;
  categories: Awaited<ReturnType<typeof menuDeLaPage>>["categories"];
}) {
  return (
    <TabBar
      tabs={tabs}
      purchasing={
        hasPermission(s.ctx, "purchases.view")
          ? { inventory: hasPermission(s.ctx, "stock.view"), recipes: hasPermission(s.ctx, "recipes.view") }
          : null
      }
      rh={!storeApp && hasPermission(s.ctx, "team.view") ? { clock: hasPermission(s.ctx, "clock.view") } : null}
      finance={
        !storeApp && hasPermission(s.ctx, "finance.view")
          ? { bank: hasPermission(s.ctx, "bank.view"), money: !droitManquant(s.ctx, "/finance/mon-argent") }
          : null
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
    />
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage(undefined, { arret: true });
  const refusal = (await cookies()).get(REFUSAL_COOKIE)?.value ?? null;
  const chosenRestaurant = (await cookies()).get(ESTABLISHMENT_COOKIE)?.value ?? "all";
  // Tablette ou téléphone appairé (HACCP ou Achats) : son module seul, sans menu ni compte.
  if (s.tablet) return cadreTablette({ ...s, tablet: s.tablet }, refusal, children);
  prevoirEveil();
  const limited = !hasPermission(s.ctx, "dashboard.view");
  // Audit vitesse du 21/12 : les lectures de l'en-tête partent ensemble (avant, le bouton « Restaurant » et le sélecteur
  // de société attendaient la fin des quatre premières, soit trois allers-retours de base au lieu d'un).
  const [notes, seen, me, layout, restaurants, switchGroups, billing, horsAcces] = await Promise.all([
    // Accessoires de l'en-tête : en panne, chacun s'efface et la page s'ouvre quand même (audit 360°, chantier 08, tour 31).
    dansLeDelai(unreadNotificationCount(s.ctx)).catch(logged("en-tete-cloche", 0)),
    dansLeDelai(seenRelease(s.ctx.userId)).catch(logged("en-tete-nouveautes", CURRENT_RELEASE.version)),
    hasPermission(s.ctx, "self.view")
      ? dansLeDelai(requestMyEmployee(s.ctx)).catch(logged("en-tete-salarie", null))
      : null,
    limited ? null : dansLeDelai(requestDashboardLayout(s.ctx)).catch(logged("en-tete-menu", null)),
    // Un seul choix du restaurant (UX-10, lot 2c) : le bouton « Restaurant » est aussi dans l'en-tête du site.
    restaurantChoices(s),
    // Sélecteur sous le logo : ses sociétés ; équipe ALTAIR (v0.307), aussi les restaurants clients (tous pour le
    // super-administrateur, ceux confiés pour un pôle), y compris pendant une assistance pour passer de l'un à l'autre.
    dansLeDelai(organizationSwitchGroups(s)).catch(logged("en-tete-societes", [])),
    dansLeDelai(currentBilling()).catch(logged("en-tete-abonnement", null)),
    dansLeDelai(avisLienHorsAcces(s)).catch(logged("en-tete-lien-restaurant", null)),
  ]);
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  const { nav, platformConsole, categories, tabs } = menuDeLaPage(s, { me, layout, billing, storeApp });
  const back = await requestPath();
  // Nouveau prestataire annoncé au propriétaire 30 jours avant (contrat de sous-traitance) ; disparaît seul à la date.
  // Sur ordinateur seulement (demande de Jonas, 29/12/2026) : jamais au téléphone ni dans une application des stores.
  const annonceErreurs =
    !storeApp &&
    s.ctx.role === "owner" &&
    !s.assistance &&
    annonceErreursUtile(s.org.createdAt, new Date()) &&
    !(await cookies()).has(COOKIE_ANNONCE_ERREURS);
  const planningOnly = isPlanningOnly(s.ctx);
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
        <input
          type="checkbox"
          id="nav-toggle"
          className="peer sr-only lg:hidden"
          aria-label="Afficher le menu de navigation"
        />
        {/* Fermé, le menu est invisible et plus seulement hors de l'écran : le clavier et le lecteur d'écran y entraient
            sans rien montrer, jusqu'à « Se déconnecter » (tour 111). */}
        <div className="print:hidden fixed inset-y-0 left-0 z-40 w-[min(300px,88vw)] -translate-x-full overflow-hidden bg-bg max-lg:invisible max-lg:peer-checked:visible transition-[translate,visibility] peer-checked:shadow-float duration-300 ease-soft peer-checked:translate-x-0 lg:sticky lg:top-0 lg:h-dvh lg:w-auto lg:translate-x-0 lg:shadow-none">
          <ActiveSidebar
            categories={categories}
            tools={<OutilsDuMenu s={s} nav={nav} notes={notes} seen={seen} switchGroups={switchGroups} back={back} />}
            account={<CompteDuTiroir s={s} />}
          />
        </div>
        <label
          htmlFor="nav-toggle"
          className="fixed inset-0 z-30 hidden bg-fg/40 peer-checked:block lg:hidden"
          aria-hidden
        />
      </aside>
      {/* Colonne du contenu à pleine hauteur (v0.684.0) : sur téléphone, le fond du contenu s'arrêtait sous la dernière carte
          et laissait voir le gris du cadre en bas de l'écran. */}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <Bandeaux s={s} billing={storeApp ? null : billing} annonceErreurs={annonceErreurs} />
        {/* RG-08 (audit Réglages, 16/12/2026) : plus de bandeau de double authentification pour les clients (aucune 2FA depuis le 04/12/2026 ; seul le compte administrateur ALTAIR garde son code). */}
        {/* En-tête : les catégories, et la pastille du compte à droite (les outils sont sous le logo, à gauche). */}
        {/* Encoche de l'iPhone (applications des stores, icône installée) : le bandeau descend sous l'heure, sinon la
            déconnexion et le profil étaient cachés derrière la barre d'état (v0.364).
            Petit téléphone et texte de l'iPhone au maximum (160 %) : le logo laisse sa place, sinon le compte sortait de
            l'écran et élargissait toute la page (l'accueil reste dans la barre du bas). */}
        <EnTete storeApp={storeApp} restaurants={restaurants} categories={categories} back={back}>
          <CompteEnTete
            s={s}
            nav={nav}
            categories={categories}
            storeApp={storeApp}
            planningOnly={planningOnly}
            notes={notes}
          />
        </EnTete>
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
              <EquipeSansReseau partout={storeApp?.code === "planning"} />
              {horsAcces && (
                <Suspense fallback={null}>
                  <LienHorsAcces e={horsAcces.e}>{horsAcces.texte}</LienHorsAcces>
                </Suspense>
              )}
              {/* Autre restaurant choisi en haut : la page repart de zéro, un texte commencé pour l'un partait chez l'autre (C07-130). */}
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
      ) : !storeApp && !limited ? (
        <UnifiedTabBar categories={categories} home="/" actions={quickActionsFor(s.ctx, viewOf(s.org))} />
      ) : (
        <BarreDuBas tabs={tabs} s={s} storeApp={storeApp} categories={categories} />
      )}
    </div>
  );
}
