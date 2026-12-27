import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { absencesOfMonth } from "@/lib/services/team/rh-overview";
import { latenessOfMonth, presenceKnownInMonth } from "@/lib/services/team/lateness";
import { pluriel } from "@/lib/format/pluriel";
import { absenceLabel, fmtHours } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-grille";
import { frShort, monthShort, nextMonth } from "@/lib/team/rh";
import { todayParis } from "@/lib/web/scope";
import { Ailleurs } from "@/components/ui/ailleurs";
import { Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "RH · Absences" };

/** Demi-journées → « 2 », « 0,5 ». */
const d = (half: number) => String(half / 2).replace(".", ",");

/** RH › Absences (v0.295) : demandes en attente et absences du mois par salarié et par type (repris du planning). */
export default async function RhAbsencesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const month =
    typeof sp.mois === "string" && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const [{ lines, kinds, pending }, lateness] = await Promise.all([
    absencesOfMonth(s.ctx, est.id, month),
    hasPermission(s.ctx, "clock.manage") ? latenessOfMonth(s.ctx, est.id, month) : null,
  ]);
  const presenceKnown = lateness?.length === 0 ? await presenceKnownInMonth(s.ctx, est.id, month) : true;
  const nav = (m: string, label: string) => (
    <Link
      href={`/rh/absences?e=${est.id}&mois=${m}`}
      scroll={false}
      className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-surface-2"
    >
      {label}
    </Link>
  );
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="absences"
      title="Absences et retards"
      description="Demandes d'absence à traiter et absences du mois, reprises du planning, et retards à l'arrivée, repris de la pointeuse."
    >
      <Ailleurs
        here={est.id}
        restaurants={scope.establishments}
        count={async (id) => (await absencesOfMonth(s.ctx, id, month)).pending.length}
        label={(n) => `${pluriel(n, "demande")} d'absence à traiter`}
        href={(id) => `/rh/absences?e=${id}`}
      />
      {pending.length > 0 && (
        <Card className="mb-4" data-absence-requests>
          <CardTitle>Demandes à traiter</CardTitle>
          <ul className="divide-y divide-border text-sm">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <b>{r.name}</b> · {absenceLabel(r.kind)} · du {frShort(r.startDate)} au {frShort(r.endDate)}
                </span>
                <Link
                  href="/equipe/demandes"
                  className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                >
                  Traiter
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <div className="mb-3 flex items-center gap-2">
          {nav(nextMonth(month, -1), "←")}
          <span className="inline-block text-sm font-semibold first-letter:uppercase" data-absence-month>
            {monthShort(month)} {month.slice(0, 4)}
          </span>
          {nav(nextMonth(month), "→")}
        </div>
        {!lines.length ? (
          <p className="text-sm text-muted">Aucune absence posée ce mois-ci (hors repos hebdomadaire).</p>
        ) : (
          <>
            <ul className="divide-y divide-border text-sm sm:hidden" data-absence-list>
              {lines.map((l) => (
                <li key={l.id} className="py-1">
                  <Link
                    href={`/equipe/${l.id}?onglet=conges`}
                    className="flex min-h-11 items-center justify-between gap-3"
                  >
                    <span className="min-w-0">
                      <span className="font-medium [overflow-wrap:anywhere]">{l.name}</span>
                      <span className="block text-xs text-muted">
                        {kinds
                          .filter((k) => l.byKind[k])
                          .map((k) => `${absenceLabel(k)} : ${d(l.byKind[k]!)}`)
                          .join(" · ")}
                      </span>
                    </span>
                    <strong className="num shrink-0">{d(l.total)} j</strong>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="overflow-x-auto max-sm:hidden">
              <table className={tableClass} data-absence-table>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    {kinds.map((k) => (
                      <th key={k} className="!text-right" title={absenceLabel(k)}>
                        {gridStyle(k).code}
                      </th>
                    ))}
                    <th className="!text-right">Total (j)</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} data-absence-row={l.name}>
                      <td>
                        <Link href={`/equipe/${l.id}?onglet=conges`} className="font-medium hover:underline">
                          {l.name}
                        </Link>
                      </td>
                      {kinds.map((k) => (
                        <td key={k} className="num text-right">
                          {l.byKind[k] ? d(l.byKind[k]!) : ""}
                        </td>
                      ))}
                      <td className="num text-right font-semibold">{d(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {lines.some((l) => l.cpCounted !== String((l.byKind.conge_paye ?? 0) / 2)) && (
          <p className="mt-3 text-xs text-muted" data-cp-counted>
            Congés payés décomptés du solde :{" "}
            {lines
              .filter((l) => l.byKind.conge_paye)
              .map((l) => `${l.name} ${l.cpCounted.replace(".", ",")} j`)
              .join(" · ")}
            . Le tableau compte tous les jours posés, dimanche compris.
          </p>
        )}
        {kinds.length > 0 && (
          <p className="mt-3 text-xs text-muted max-sm:hidden">
            {kinds.map((k) => `${gridStyle(k).code} = ${absenceLabel(k)}`).join(" · ")}. En jours (demi-journée = 0,5).
          </p>
        )}
      </Card>
      {lateness && (
        <Card className="mt-4" data-lateness>
          <CardTitle>Retards du mois</CardTitle>
          {!lateness.length ? (
            <p className="text-sm text-muted">
              {presenceKnown
                ? "Aucun retard de plus de 5 minutes ni shift manqué ce mois-ci."
                : "Personne n'a pointé ce mois-ci : les retards ne peuvent pas être calculés."}
            </p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {lateness.map((l) => (
                <li key={l.id} data-lateness-row={l.name}>
                  <details className="group py-1">
                    <summary className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        <ChevronRight
                          className="h-4 w-4 text-muted transition-transform group-open:rotate-90"
                          aria-hidden
                        />
                        {l.name}
                      </span>
                      <span className="num text-muted">
                        {l.late.length > 0 && (
                          <>
                            <b className="text-fg">{pluriel(l.late.length, "retard")}</b>,{" "}
                            {l.totalMinutes < 60 ? `${l.totalMinutes} min` : fmtHours(l.totalMinutes)} au total
                          </>
                        )}
                        {l.late.length > 0 && l.noShows.length > 0 && " · "}
                        {l.noShows.length > 0 && (
                          <span className="font-medium text-danger">{pluriel(l.noShows.length, "shift manqué")}</span>
                        )}
                      </span>
                    </summary>
                    <ul className="num mb-2 space-y-1 pl-5 text-muted">
                      {l.late.map((x) => (
                        <li key={`${x.date}${x.planned}`}>
                          <Link
                            href={`/pointeuse/emargement?e=${est.id}&d=${x.date}`}
                            className="inline-flex min-h-9 items-center hover:underline"
                          >
                            {frShort(x.date)} : prévu {x.planned.replace(":", "h")}, arrivé{" "}
                            {x.arrived.replace(":", "h")} ({x.minutes} min)
                          </Link>
                        </li>
                      ))}
                      {l.noShows.map((x, i) => (
                        <li key={`n${x}${i}`}>
                          <Link
                            href={`/pointeuse/emargement?e=${est.id}&d=${x}`}
                            className="inline-flex min-h-9 items-center hover:underline"
                          >
                            {frShort(x)} : pas venu
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">
            Arrivée pointée plus de 5 minutes après l&apos;heure prévue. Si vous avez validé d&apos;autres heures, ce
            sont elles qui comptent. Aucune retenue n&apos;est faite sur la paie.
          </p>
        </Card>
      )}
    </RhShell>
  );
}
