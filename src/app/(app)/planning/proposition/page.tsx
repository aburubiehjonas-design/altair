import { isCalendarDay } from "@/lib/format/date-heure";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import { addDays, mondayOf, shortDate } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { PeriodNav } from "@/components/ui/period-nav";
import { loadScope } from "../../scope-data";
import { Besoin, ChoixDuRestaurant, ShiftsProposes } from "./parties";

export const metadata: Metadata = { title: "Planning proposé" };

const isDate = (v: unknown): v is string => typeof v === "string" && isCalendarDay(v);
export default async function PlanningProposalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning proposé" />
        <EmptyState title="Aucun établissement">
          Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
        </EmptyState>
      </>
    );
  const today = todayParis();
  // Par défaut : la semaine prochaine (celle qu'on prépare).
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : addDays(today, 7));
  const p = await autoPlanningProposal(s.ctx, est.id, monday);
  const canManage = hasPermission(s.ctx, "team.manage");
  const base = `/planning/proposition?e=${est.id}`;

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Planning proposé"
        description={`Proposition de shifts pour ${est.name}, calculée d'après le chiffre d'affaires prévu (jours fériés, vacances scolaires et événements compris), vos horaires habituels et les contrats. Rien n'est publié : vous relisez, ajoutez au planning en brouillon, puis publiez.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {scope.establishments.length > 1 && (
              <ChoixDuRestaurant ests={scope.establishments} est={est.id} monday={monday} />
            )}
            <Link href={`/planning?e=${est.id}&semaine=${monday}`} className="text-sm text-muted hover:text-fg">
              Ouvrir le planning
            </Link>
          </div>
        }
      />

      <div className="mb-4">
        <PeriodNav
          prev={`${base}&semaine=${addDays(monday, -7)}`}
          next={`${base}&semaine=${addDays(monday, 7)}`}
          unit="semaine"
        >
          Semaine du {shortDate(monday)} au {shortDate(addDays(monday, 6))}
        </PeriodNav>
      </div>
      <Besoin p={p} est={est.id} />

      <ShiftsProposes p={p} est={est.id} monday={monday} today={today} canManage={canManage} />
    </>
  );
}
