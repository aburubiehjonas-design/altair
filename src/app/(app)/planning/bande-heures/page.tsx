import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  hourBankBalances,
  hourBankEnabled,
  hourBankYear,
  staffToPost,
  hourBankYearStart,
} from "@/lib/services/team/hour-bank";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { Activation, Detail, JoursAPoser, Soldes } from "./parties";

export const metadata: Metadata = { title: "Bande d'heures" };

export default async function HourBankPage({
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
        <PageHeader eyebrow="RH & Planning" title="Bande d'heures" />
        <EmptyState title="Aucun établissement" />
      </>
    );
  const canManage = hasPermission(s.ctx, "team.manage");
  const today = todayParis(),
    thisYear = hourBankYear(today),
    past = sp.annee === String(thisYear - 1),
    year = past ? thisYear - 1 : thisYear,
    asOf = past ? addDays(hourBankYearStart(thisYear), -1) : today;
  const [on, list] = await Promise.all([
    hourBankEnabled(s.ctx, est.id),
    hourBankBalances(s.ctx, est.id, asOf, { includePlanned: true }),
  ]);
  const pick = typeof sp.salarie === "string" ? sp.salarie : null;
  const sel = list.find((e) => e.id === pick) ?? list.find((e) => e.weeks.length) ?? null;
  const toPost = staffToPost(list, { on, past, today });
  const back = (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <Link
        href={`/planning/bande-heures?e=${est.id}${past ? "" : `&annee=${thisYear - 1}`}`}
        className="text-sm text-muted hover:text-fg"
      >
        {past ? `Revenir à ${thisYear}` : `Voir ${thisYear - 1}`}
      </Link>
      <Link href={`/planning?e=${est.id}`} className="hidden text-sm text-muted hover:text-fg lg:inline">
        ← Retour au planning
      </Link>
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Bande d'heures"
        description={`Lissage annuel ${year} · compteurs remis à 0 au 1er janvier ${year + 1} (chaque semaine compte dans l'année de son lundi)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EstablishmentPicker
              action="/planning/bande-heures"
              establishments={scope.establishments}
              selected={est.id}
            />
            {back}
          </div>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Activation est={est.id} on={on} canManage={canManage} />
          <Card>
            {!list.length ? (
              <p className="text-sm text-muted">Aucun salarié sous contrat cette année.</p>
            ) : (
              <Soldes
                list={list}
                sel={sel?.id}
                href={(id) => `/planning/bande-heures?e=${est.id}&salarie=${id}${past ? `&annee=${year}` : ""}`}
              />
            )}
            {toPost.length > 0 && <JoursAPoser staff={toPost} />}
          </Card>
        </div>
        <Card>
          <Ensuite>
            {!sel ? (
              <p className="text-sm text-muted">Aucune semaine planifiée cette année.</p>
            ) : (
              <Detail sel={sel} today={today} year={year} />
            )}
          </Ensuite>
        </Card>
      </div>
    </>
  );
}
