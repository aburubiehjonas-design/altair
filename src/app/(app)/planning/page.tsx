import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { PlanningGrid, PlanningToast } from "./grid";
import { loadPlanningView } from "./view-data";
import { shiftStates } from "@/lib/services/team/planning";
import { packShiftStates } from "@/lib/team/shift-state-pack";
import { DAY_LABELS, addDays, shortDate } from "@/lib/team/planning";
import { PlanningToolbar } from "./planning-toolbar";
import { WeekNotices } from "./week-notices";
import { WeekTable } from "./week-table";
import { WeekFooter } from "./week-footer";
import { DayView } from "./day-view";
import { HoursView } from "./hours-view";

export const metadata: Metadata = { title: "Planning" };

export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const v = await loadPlanningView(s, sp);
  if (!v)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning" />
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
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
      employees={employees}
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
      {panel}
      <PlanningToast />

      {!w.rows.length && !w.unassigned.length ? (
        <EmptyState
          title="Personne à planifier"
          action={
            canManage ? (
              <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>
                Créer une fiche salarié
              </Link>
            ) : undefined
          }
        >
          Le planning affiche les salariés de {est.name} sous contrat cette semaine.
        </EmptyState>
      ) : vue === "semaine" ? (
        <WeekTable v={v} />
      ) : vue === "jour" ? (
        <DayView v={v} />
      ) : (
        <HoursView v={v} />
      )}

      <WeekFooter v={v} />
    </PlanningGrid>
  );
}
