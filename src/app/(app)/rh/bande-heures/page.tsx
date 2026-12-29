import { StaffSearch, nomCherche, parNomSimple } from "../../pointeuse/staff-search";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { hourBankBalances, hourBankEnabled, hourBankYear, hourBankYearStart } from "@/lib/services/team/hour-bank";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { Panneau, Tableau, signed } from "./parties";

export const metadata: Metadata = { title: "RH · Bande d'heures" };

/** RH › Bande d'heures (v0.295) : solde de chacun, en heures et en journées de 8 h ; corriger ou reporter sur l'année suivante. */
export default async function RhHourBankPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis(),
    thisYear = hourBankYear(today),
    // L'année précédente reste ouverte : dernières heures validées en janvier, solde oublié à reporter.
    past = sp.annee === String(thisYear - 1),
    year = past ? thisYear - 1 : thisYear,
    asOf = past ? addDays(hourBankYearStart(thisYear), -1) : today;
  const canManage = hasPermission(s.ctx, "team.manage");
  const [on, list] = await Promise.all([
    hourBankEnabled(s.ctx, est.id),
    hourBankBalances(s.ctx, est.id, asOf, { includePlanned: true }),
  ]);
  // Premier trimestre : soldes de l'an dernier ni soldés ni reportés.
  const forgotten =
    on && !past && today.slice(5) < "04-01" && Number(today.slice(0, 4)) === thisYear
      ? (await hourBankBalances(s.ctx, est.id, addDays(hourBankYearStart(thisYear), -1), {}))
          .map((e) => ({ name: e.name, minutes: e.projected - (e.reportedOut ?? 0) }))
          .filter((e) => Math.abs(e.minutes) >= 30)
      : [];
  const open = typeof sp.salarie === "string" ? sp.salarie : null;
  const mode = sp.action === "reporter" ? "reporter" : sp.action === "corriger" ? "corriger" : null;
  const cherche = nomCherche(sp.q);
  const vus = parNomSimple(list, cherche);
  const sel = list.find((e) => e.id === open) ?? null;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="bande"
      title="Bande d'heures (lissage)"
      description="Solde en cours de chacun, en heures et en journées de 8 h ; corriger ou reporter sur l'année suivante."
    >
      {!on && (
        <p className="mb-4 rounded-xl border border-border bg-surface-2/60 p-3 text-sm" data-bank-off>
          La bande d&apos;heures est désactivée pour ce restaurant.{" "}
          <Link href={`/planning/bande-heures?e=${est.id}`} className="font-semibold underline">
            L&apos;activer
          </Link>{" "}
          (les corrections et reports restent possibles).
        </p>
      )}
      {forgotten.length > 0 && (
        <p
          className="mb-4 rounded-xl border border-wait-line bg-wait-soft p-3 text-sm text-wait-deep"
          data-bank-forgotten
        >
          Soldes de {thisYear - 1} pas encore reportés :{" "}
          {forgotten
            .slice(0, 6)
            .map((e) => `${e.name} (${signed(e.minutes)})`)
            .join(", ")}
          {forgotten.length > 6 ? ` et ${forgotten.length - 6} de plus` : ""}.{" "}
          <Link href={`/rh/bande-heures?e=${est.id}&annee=${thisYear - 1}`} className="font-semibold underline">
            Voir {thisYear - 1}
          </Link>
        </p>
      )}
      <p className="mb-3 text-sm">
        <Link
          href={`/rh/bande-heures?e=${est.id}${past ? "" : `&annee=${thisYear - 1}`}`}
          className="font-semibold underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          data-bank-year
        >
          {past ? `Revenir à ${thisYear}` : `Voir ${thisYear - 1}`}
        </Link>
      </p>
      <Card>
        {!list.length ? (
          <p className="text-sm text-muted">Aucun salarié sous contrat cette année.</p>
        ) : (
          <div className="space-y-3">
            <StaffSearch
              action="/rh/bande-heures"
              keep={{ e: est.id, ...(past ? { annee: String(year) } : {}) }}
              q={cherche}
              total={list.length}
              found={vus.length}
            />
            <Tableau
              est={est.id}
              list={vus}
              year={year}
              asOf={asOf}
              past={past}
              canManage={canManage}
              cherche={cherche}
            />
          </div>
        )}
        {canManage && sel && mode && (
          <Panneau est={est.id} sel={sel} mode={mode} year={year} past={past} today={today} />
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Corriger = ajouter ou retirer des heures (motif obligatoire, journal). Le report repart au 1er janvier avec ce
        solde au lieu de 0 ; chaque semaine compte en entier dans l&apos;année de son lundi. Il figure dans
        l&apos;export comptable. Une journée de récupération (RB) vaut 8 h.
      </p>
    </RhShell>
  );
}
