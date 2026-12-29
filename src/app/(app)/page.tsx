import { dansLeDelai, LECTURE_CHIFFRES_MS } from "@/lib/delai";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { landingFor } from "@/lib/shell/navigation";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { ServiceBriefingCard } from "@/components/home/service-briefing";
import { serviceBriefing, type ServiceBriefing } from "@/lib/services/steering/service-briefing";
import { PacksHome } from "./packs-home";
import { menuCategories } from "./menu-categories";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { parseTimeChoice } from "@/lib/home/todo";
import { ModuleChooser } from "./module-chooser";
import { tabletsByPack } from "@/lib/services/account/tablets";
import { reservationsAVenir } from "@/lib/services/reservations/a-venir";
import { chooserSummary } from "@/lib/services/account/module-packs";
import { homeSetup } from "@/lib/services/steering/home-setup";
import { setupNeeded, setupProgress } from "@/lib/home/setup";
import { homeHidden } from "@/lib/services/steering/home-prefs";
import { canSeeHomeFigures, homeFigures, type HomeFigures } from "@/lib/services/steering/home-figures";
import { expectedBriefLines, homeBrief, type BriefInput } from "@/lib/home/figures";
import { HOME_TILES, type HomeItemKey } from "@/lib/home/prefs";
import { avecLieu } from "@/lib/home/lieu";
import { frDate } from "@/lib/home/dates";
import { todayParis } from "@/lib/web/scope";
import { logged } from "@/lib/fallback";
import { BriefCard, FiguresSkeleton, KeyFigures } from "@/components/home/key-figures";
import { DisplayForm } from "@/components/home/display-form";
import { Alert } from "@/components/ui/primitives";
import { loadScope } from "./scope-data";
import { SetupCard } from "@/components/home/setup-card";
export const metadata: Metadata = { title: "Accueil" };

type Session = Awaited<ReturnType<typeof requirePage>>;
type EnBref = Pick<BriefInput, "urgent" | "tonight" | "openShifts" | "away" | "openAt" | "awayAt" | "lateDeliveries">;

/** Comptes qui n'ont pas l'accueil d'un restaurant : envoyés sur leur page d'arrivée. */
async function renvoiHorsAccueil(s0: Session, view: ReturnType<typeof viewOf>) {
  // Administration ALTAIR (v0.234) : l'administrateur principal n'a pas de restaurant ; sans établissement dans le compte
  // ouvert, l'accueil d'un membre de l'équipe ALTAIR (super-administrateur ou pôle) est l'espace administrateur.
  // v0.330 : le compte ALTAIR lui-même (société de test) n'est jamais un restaurant, même s'il garde un établissement.
  if (s0.user.platformAdmin && !s0.tablet && (s0.org.isTest || (await listEstablishments(s0.ctx)).length === 0))
    redirect("/plateforme");
  // Compte « Employé » : son espace remplace le centre de commande.
  // Compte sans centre de commande : sa page d'arrivée (espace salarié, HACCP, ou premier onglet permis, MET-011).
  if (!hasPermission(s0.ctx, "dashboard.view"))
    redirect(landingFor(s0.ctx, { hasEmployee: false, view, centralPurchasing: isCentralPurchasing(s0.user) }));
}

/** Ce que « En bref » dit de la journée : tâches, équipe et livraisons en retard. */
function enBref(
  tasks: Awaited<ReturnType<typeof homeTodo>>["tasks"],
  briefing: ServiceBriefing,
  place: string | null,
): EnBref {
  const urgent = tasks.filter((t) => t.level === "urgent");
  const tonight = tasks.filter((t) => t.level === "jour");
  return {
    urgent: { count: urgent.length, first: urgent[0]?.title ?? null },
    tonight: { count: tonight.length, first: tonight[0]?.title ?? null, hour: tonight[0]?.hour ?? null },
    openShifts: briefing.team?.open ?? 0,
    away: briefing.team?.away ?? 0,
    openAt: briefing.team?.openAt ?? place ?? undefined,
    awayAt: briefing.team?.awayAt ?? place ?? undefined,
    lateDeliveries: briefing.deliveries?.late ?? 0,
  };
}

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s0 = await requirePage();
  const view = viewOf(s0.org);
  await renvoiHorsAccueil(s0, view);
  const canManageModules = hasPermission(s0.ctx, "structure.manage") && (await coversAllEstablishments(s0.ctx));
  // Restaurant inscrit qui n'a pas encore choisi ses modules (v0.348) : écran de choix à la première connexion.
  if (!s0.org.modulesChosenAt && canManageModules) {
    return <ModuleChooser firstName={s0.user.displayName.split(" ")[0] ?? ""} summary={await chooserSummary(s0.ctx)} />;
  }
  // Accueil des modules choisis (le centre de commande Finance et Pilotage a été retiré, v0.747).
  const sp = await searchParams;
  // « Bien démarrer avec ALTAIR » retiré du site (demande du porteur, 05/12/2026).
  // Accueil « À faire » (v0.448) : les tâches des modules cochés, rangées par importance.
  // Audit 360° (v0.891) : l'accueil suit le restaurant choisi dans l'en-tête, comme toutes les autres pages.
  const scope = await loadScope(s0.ctx, sp, { allowEmpty: true });
  const one = scope.selection === "all" ? null : scope.establishments.find((e) => e.id === scope.selection);
  const ids = scope.establishmentIds;
  // Le restaurant affiché suit chaque lien ; « Tous » demandé dans l'adresse reste « Tous » sur les liens de l'accueil.
  const several = scope.establishments.length > 1;
  const place = several ? (one?.id ?? null) : null;
  const lieu = several && sp.e ? scope.selection : place;
  const today = todayParis();
  // Lancé tout de suite, attendu un court instant : prêts, les chiffres partent avec la page ; trop longs, ils arrivent
  // ensuite à leur place sans retarder les tâches.
  const figures = dansLeDelai(homeFigures(s0.ctx, view.packs, ids, today), LECTURE_CHIFFRES_MS).catch(
    logged("accueil-chiffres", "error" as const),
  );
  const ready = Promise.race([figures, new Promise<null>((r) => setTimeout(r, FIGURES_WAIT_MS, null))]);
  // « Mise en place » (audit nouveau membre, 21/12/2026) : tant que l'essentiel des modules n'est pas paramétré, une carte
  // remplace « Rien à faire, tout est à jour ».
  const [todo, briefing, setup, hidden, menu, early] = await Promise.all([
    homeTodo(s0.ctx, view.packs, new Date(), ids),
    serviceBriefing(s0.ctx, view.packs, new Date(), undefined, ids).catch(
      logged("accueil-jour", {} as ServiceBriefing),
    ),
    homeSetup(s0.ctx, view.packs, undefined, one?.id).catch(logged("accueil-mise-en-place", null)),
    dansLeDelai(homeHidden(s0.ctx)).catch(logged("accueil-affichage", new Set<HomeItemKey>())),
    menuCategories(s0),
    ready,
  ]);
  // Carte des modules ouverte : dit les tables déjà prises avant de masquer Marketing (CA07-01).
  const reservations =
    canManageModules && sp.modules === "1" && view.packs.includes("marketing")
      ? await reservationsAVenir(s0.ctx).catch(logged("accueil-reservations", 0))
      : 0;
  // … et les tablettes que ce choix arrêterait (C07-189).
  const tablettes =
    canManageModules && sp.modules === "1" ? await tabletsByPack(s0.ctx).catch(logged("accueil-tablettes", {})) : {};
  const showSetup = !!setup && !hidden.has("mise-en-place") && setupNeeded(setup.steps);
  const progress = showSetup ? setupProgress(setup.steps) : null;
  const withFigures = canSeeHomeFigures(s0.ctx, view.packs) && ids.length > 0;
  // Un restaurant qui a déjà des ventes voit ses chiffres d'abord, même si sa mise en place est peu avancée.
  const hasNumbers = !!early && early !== "error" && (!early.noSales || !!early.lastSale);
  const brief = enBref(todo.tasks, briefing, place);
  const bookingsHref =
    !pathHidden("/reservations-google", view) && hasPermission(s0.ctx, "reservations.view")
      ? "/reservations-google"
      : null;
  const menuHref: Partial<Record<string, string>> = Object.fromEntries(
    menu.map((c) => [c.code, avecLieu(c.href, place)]),
  );
  return (
    <PacksHome
      firstName={s0.user.displayName.split(" ")[0] ?? ""}
      packs={view.packs}
      hiddenNotice={sp.masque === "1"}
      todo={{ ...todo, tasks: todo.tasks.map((t) => ({ ...t, href: avecLieu(t.href, place) })) }}
      lieu={lieu}
      hautRempli={withFigures && !hidden.has("chiffres")}
      time={parseTimeChoice(sp.temps)}
      longDay={frDate(today, "long")}
      placeName={several ? (one?.name ?? "Tous les restaurants") : null}
      administratifHref={menuHref.administratif ?? null}
      menuHref={menuHref}
      canManage={canManageModules}
      manageOpen={sp.modules === "1"}
      reservations={reservations}
      tablettes={tablettes}
      hidden={hidden}
      displayOpen={sp.affichage === "1"}
      display={<DisplayForm hidden={hidden} withFigures={withFigures} />}
      figures={
        <Chiffres
          figures={figures}
          withFigures={withFigures}
          hidden={hidden}
          brief={brief}
          connectHref={hasPermission(s0.ctx, "structure.manage") ? "/administration/connexions" : null}
        />
      }
      briefing={
        hidden.has("jour") ? null : (
          <ServiceBriefingCard b={briefing} haccp={todo.haccp} bookingsHref={bookingsHref} lieu={lieu} />
        )
      }
      setup={
        showSetup ? (
          <SetupCard
            steps={setup.steps.map((x) => ({ ...x, href: avecLieu(x.href, place) }))}
            establishmentName={setup.multi ? setup.establishmentName : null}
            repriseHref={setup.reprise ? `/administration/etablissements/${setup.establishmentId}#reprise` : null}
          />
        ) : null
      }
      setupFirst={!!progress && progress.done * 2 < progress.total && !hasNumbers}
    />
  );
}

/** Attente maximale des chiffres avant d'envoyer la page sans eux (ils suivent dans la même réponse). */
const FIGURES_WAIT_MS = 400;

/** Les chiffres, ou leur place réservée pendant leur calcul. */
function Chiffres({
  figures,
  withFigures,
  hidden,
  brief,
  connectHref,
}: {
  figures: Promise<HomeFigures | null | "error">;
  withFigures: boolean;
  hidden: ReadonlySet<HomeItemKey>;
  brief: EnBref;
  connectHref: string | null;
}) {
  return (
    <Suspense
      fallback={
        withFigures ? (
          <FiguresSkeleton
            count={hidden.has("chiffres") ? 0 : HOME_TILES.filter((t) => !hidden.has(t.key)).length}
            brief={hidden.has("bref") ? 0 : expectedBriefLines(brief)}
          />
        ) : null
      }
    >
      <FiguresBlock figures={figures} hidden={hidden} brief={brief} connectHref={connectHref} />
    </Suspense>
  );
}

/** « En bref » puis « Chiffres clés », selon ce que la personne a choisi d'afficher. */
async function FiguresBlock({
  figures,
  hidden,
  brief,
  connectHref,
}: {
  figures: Promise<HomeFigures | null | "error">;
  hidden: ReadonlySet<HomeItemKey>;
  brief: EnBref;
  connectHref: string | null;
}) {
  const f = await figures;
  const known = f && f !== "error" ? f : null;
  const lines = homeBrief({
    ...brief,
    tiles: known?.tiles ?? [],
    monthName: known?.monthName ?? "",
    lastSale: known?.shut ? null : known?.lastSale,
  });
  const tiles = known?.tiles.filter((t) => !hidden.has(t.key)) ?? [];
  return (
    <>
      {!hidden.has("bref") && <BriefCard lines={lines} />}
      {f === "error" && !hidden.has("chiffres") && (
        <div className="mb-6" data-home-figures-error>
          <Alert tone="warning" title="Les chiffres clés n'ont pas pu être calculés.">
            Rechargez la page dans un instant. Le reste de l&apos;accueil est à jour.
          </Alert>
        </div>
      )}
      {known && !hidden.has("chiffres") && (known.noSales || tiles.length > 0) && (
        <KeyFigures f={known} tiles={tiles} connectHref={connectHref} />
      )}
    </>
  );
}
