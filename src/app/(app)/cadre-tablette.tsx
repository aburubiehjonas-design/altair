/** Cadre des pages sur une tablette ou un téléphone appairé (voir `layout.tsx`). */
import { serviceDay } from "@/lib/haccp/service-time";
import { requestPathAndSearch, type requirePage } from "@/lib/auth/session";
import { TabBar } from "@/components/shell/tab-bar";
import { AltairMark } from "@/components/brand/logo";
import { OperatorBar } from "../tablette/operator-bar";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { EnvoiEnAttente } from "@/components/haccp/envoi-en-attente";
import { HaccpWhoBar, HaccpWhoGate } from "../tablette/haccp-who-bar";
import { haccpPeople } from "@/lib/services/account/tablets";
import { Suspense } from "react";
import {
  BackCloses,
  FocusOnScreen,
  FloatingDetails,
  KeepAwake,
  KeepFolds,
  SearchOnTop,
  ShowReply,
  AncreAuClavier,
  KeepSearch,
} from "@/components/shell/plus-tard";
import { KeepInput } from "@/components/shell/keep-input";
import { KeepScroll } from "@/components/shell/keep-scroll";
import { NavProgress } from "@/components/shell/nav-progress";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import {
  DayWatch,
  AppPushBridge,
  DeviceLogout,
  PullToRefresh,
  StoreAppFiles,
  TabletTabs,
} from "@/components/shell/store-app-only";
import { StoreAppUpdate } from "@/components/shell/store-app-update";
import { RefusalNotice } from "@/components/shell/refusal-notice";
import { BehindGate } from "../tablette/behind-gate";
import { REFUSAL_COOKIE, REFUS_PRENOM } from "@/lib/actions/refusal";
import { ScrollRegions } from "@/components/shell/scroll-regions";
import { HelpTrigger, PageHelp } from "@/components/help/page-help";

type Session = Awaited<ReturnType<typeof requirePage>>;

/** HACCP ou Achats : son module seul, sans menu ni compte. */
export async function cadreTablette(
  s: Session & { tablet: NonNullable<Session["tablet"]> },
  /** Refus de l'envoi précédent. */ refusal: string | null,
  children: React.ReactNode,
) {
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
