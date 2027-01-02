import "./grille.css";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { PlanningGrid } from "./grid";
import { PlanningToast } from "./grille/gestes";
import { loadPlanningView } from "./view-data";
import { shiftStates } from "@/lib/services/team/planning-retablir";
import { packAilleurs } from "@/lib/team/ailleurs-pack";
import { packShiftStates } from "@/lib/team/shift-state-pack";
import { DAY_LABELS, addDays, shortDate } from "@/lib/team/planning";
import { PlanningToolbar } from "./planning-toolbar";
import { WeekNotices } from "./week-notices";
import { WeekTable } from "./week-table";
import { Ensuite } from "@/components/ui/ensuite";
import { WeekFooter } from "./week-footer";
import { DayView } from "./day-view";
import { HoursView } from "./hours-view";
import { PersonneAPlanifier, SansContrat } from "./personne-a-planifier";
import { equipeHorsPlanning } from "@/lib/services/team/planning-hors";
import { MonthView } from "./month-view";
import { planningMonthView } from "@/lib/services/team/planning-month";
import { hasPermission } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { mondayOf } from "@/lib/team/planning";
import { loadScope } from "../scope-data";
import { isDate } from "./format";

export const metadata: Metadata = { title: "Planning" };

export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  if (sp.vue === "mois") return <MonthPage s={s} sp={sp} />;
  const v = await loadPlanningView(s, sp);
  if (!v)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning" />
        <EmptyState title="Aucun établissement">
          Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
        </EmptyState>
      </>
    );
  const { est, monday, vue, jour, w, canManage, base, employees, panel, tplView, favoriteAbsences } = v;
  // Lot 2 (audit RH 20/12) : état des shifts de la semaine pour « Annuler » / « Rétablir » (gestionnaires seulement).
  const undoState = canManage ? packShiftStates(await shiftStates(s.ctx, est.id, monday, addDays(monday, 6))) : [];
  return (
    <PlanningGrid
      establishmentId={est.id}
      canManage={canManage}
      templates={tplView}
      favoriteAbsences={favoriteAbsences}
      undoState={undoState}
      leaveRule={v.leaveRule}
      employees={employees}
      ailleurs={canManage ? packAilleurs(monday, v.ailleurs, v.sansRepos) : null}
      days={w.days.map((d, i) => ({ date: d, label: `${DAY_LABELS[i]} ${shortDate(d)}` }))}
      publishLabel={
        w.status === "brouillon"
          ? "Planning non publié"
          : w.status === "modifie"
            ? "Modifié depuis la publication"
            : w.publishedTeams
              ? `Publié pour ${w.publishedTeams.join(", ")}`
              : "Planning publié"
      }
      baseHref={`${base}&semaine=${monday}${vue === "jour" ? `&vue=jour&jour=${jour}` : vue === "heures" ? "&vue=heures" : ""}`}
    >
      <h1 className="sr-only">Planning</h1>
      <PlanningToolbar v={v} />
      <WeekNotices v={v} />
      {canManage && <SansContrat liste={w.hors.sansContrat} />}
      {panel}
      <PlanningToast />

      {!w.rows.length && !w.unassigned.length ? (
        <PersonneAPlanifier
          hors={w.hors}
          nom={est.name}
          canManage={canManage}
          periode="cette semaine"
          versDate={(d) => `/planning?e=${est.id}&semaine=${mondayOf(d)}`}
        />
      ) : vue === "semaine" ? (
        <WeekTable v={v} />
      ) : vue === "jour" ? (
        <DayView v={v} />
      ) : (
        <HoursView v={v} />
      )}

      <Ensuite>
        <WeekFooter v={v} />
      </Ensuite>
    </PlanningGrid>
  );
}

/** Vue Mois : lecture légère du mois ; la semaine entière n'est lue que pour ouvrir la fenêtre d'une case. */
async function MonthPage({
  s,
  sp,
}: {
  s: Awaited<ReturnType<typeof requirePage>>;
  sp: Record<string, string | string[] | undefined>;
}) {
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning" />
        <EmptyState title="Aucun établissement">
          Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
        </EmptyState>
      </>
    );
  const today = todayParis();
  const month =
    typeof sp.mois === "string" && /^\d{4}-\d{2}$/.test(sp.mois) && isDate(`${sp.mois}-01`)
      ? sp.mois
      : (isDate(sp.date) ? sp.date : today).slice(0, 7);
  const canManage = hasPermission(s.ctx, "team.manage");
  const editing = canManage && isDate(sp.date) && !!(sp.shift || sp.ajout || sp.absence);
  const [m, v] = await Promise.all([
    planningMonthView(s.ctx, est.id, month, { team: typeof sp.equipe === "string" ? sp.equipe : null }),
    editing ? loadPlanningView(s, { ...sp, semaine: mondayOf(sp.date as string) }) : null,
  ]);
  const hors = m.sections.length ? null : await equipeHorsPlanning(s.ctx, est.id, `${month}-31`);
  return (
    <>
      <h1 className="sr-only">Planning du mois</h1>
      <MonthView
        m={m}
        establishments={scope.establishments.map((e) => ({ id: e.id, name: e.name }))}
        estId={est.id}
        canManage={canManage}
        today={today}
      />
      {hors && (
        <div className="mt-4">
          <PersonneAPlanifier
            hors={hors}
            nom={est.name}
            canManage={canManage}
            periode="ce mois-ci"
            versDate={(d) => `/planning?e=${est.id}&vue=mois&mois=${d.slice(0, 7)}`}
          />
        </div>
      )}
      {v?.panel}
    </>
  );
}
