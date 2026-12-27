import type { Metadata } from "next";
import { FileText } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  WEEKDAYS_SHORT,
  dayLabel,
  openWeekLabel,
  euros,
  isoWeekday,
  minus,
  monthName,
  ofMonth,
  percent,
  rangeLabel,
  weekLabel,
} from "@/lib/administratif/objectives";
import { periodKpis } from "@/lib/administratif/objective-pdf";
import { weekReview } from "@/lib/services/administratif/administratif-objectifs";
import { addDays } from "@/lib/finance";
import { mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { pluriel } from "@/lib/format/pluriel";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { linkButton } from "../../link-button";
import { mailPdfAction } from "../actions";
import { OneClick } from "../mail-button";
import { GapChart, Insights, KpiRow, Meter, NoSales, ObjectifShell, PeriodNav, Provenance } from "../parts";
import { shownWeek } from "../periods";

export const metadata: Metadata = { title: "Administratif · Point de la semaine" };

/** Objectif et analyses › Semaine (v0.805) : la semaine finie face à son objectif, et ce qu'il reste à faire dans le mois. */
export default async function SemainePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  if (!hasPermission(s.ctx, "sales.view"))
    return (
      <EmptyState title="Réservé aux comptes qui voient les ventes">Demandez l&apos;accès à la direction.</EmptyState>
    );
  const today = todayParis();
  const r = await weekReview(s.ctx, est.id, shownWeek(sp.jour, today), today);
  const link = (day: string) => `/administratif/objectif/semaine?e=${est.id}&jour=${day}`;
  const next = addDays(r.from, 7);
  return (
    <ObjectifShell
      tab="/semaine"
      description="La semaine finie face à son objectif, préparée toute seule avec la caisse et le planning."
      est={est}
      ests={scope.establishments}
      actions={
        r.until && (
          <>
            <OneClick
              action={mailPdfAction}
              hidden={{ establishmentId: est.id, kind: "semaine", at: r.from }}
              label="Recevoir par e-mail"
              pendingLabel="Envoi…"
              icon
            />
            <a
              href={`/administratif/objectif/semaine/pdf?e=${est.id}&jour=${r.from}`}
              target="_blank"
              rel="noopener"
              className={linkButton("primary")}
            >
              <FileText className="h-4 w-4" aria-hidden />
              Point de la semaine (PDF)
            </a>
          </>
        )
      }
    >
      <PeriodNav
        title={`Semaine ${weekLabel(r.from, r.to)}`}
        before={{ href: link(addDays(r.from, -7)), label: "Semaine d'avant" }}
        after={next <= mondayOf(today) ? { href: link(next), label: "Semaine d'après" } : null}
      />
      {!r.until || r.totals.sales === null ? (
        <NoSales
          canConnect={hasPermission(s.ctx, "connect.manage")}
          last={r.source.through ? { through: r.source.through, href: link(r.source.through) } : null}
        />
      ) : (
        <>
          {r.partial && (
            <p className="mb-3 text-sm text-muted">Chiffres jusqu&apos;au {dayLabel(r.until)}, objectif compris.</p>
          )}
          <KpiRow list={periodKpis(r, !hasPermission(s.ctx, "finance.view"))} />
          <div className="mt-5 grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card>
              <CardTitle>Écart à l&apos;objectif, jour par jour</CardTitle>
              {r.totals.goal === null ? (
                <p className="text-sm text-muted">
                  Pas d&apos;objectif pour {monthName(r.withoutGoal ?? r.month)} : fixez-le dans l&apos;onglet Objectif
                  pour voir les écarts.
                </p>
              ) : (
                <GapChart
                  label="Écart à l'objectif de chaque jour"
                  rows={r.days.map((d) => ({
                    label: WEEKDAYS_SHORT[isoWeekday(d.date) - 1]!,
                    gap: minus(d.sales, d.goal),
                  }))}
                />
              )}
            </Card>
            <Card>
              <CardTitle>Ce qu&apos;il faut retenir</CardTitle>
              <Insights list={r.insights} />
            </Card>
          </div>
          <Card className="mt-5" data-month-weeks>
            <CardTitle>Le mois {ofMonth(r.month)}, semaine après semaine</CardTitle>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {r.monthWeeks.map((w) => (
                <li
                  key={w.from}
                  className={cn(
                    "rounded-[var(--radius-card)] border p-3.5",
                    w.shown ? "border-[var(--mod-administratif)]" : "border-border",
                  )}
                >
                  <span className="block text-sm font-semibold">{rangeLabel(w.from, w.to)}</span>
                  <span className="num mt-1 block text-lg font-bold">
                    {w.state === "a_venir"
                      ? "À venir"
                      : w.state === "en_cours" && w.done.sales === null
                        ? "En cours"
                        : euros(w.done.sales)}
                  </span>
                  <Meter pct={w.done.pct} />
                  <span className="mt-1.5 block text-sm text-muted">
                    {w.goal === null
                      ? "Pas d'objectif"
                      : w.state === "finie" && w.done.pct
                        ? `${percent(w.done.pct)} de l'objectif`
                        : `${w.state === "en_cours" && w.done.sales !== null ? `${openWeekLabel(w.to, today)}, objectif` : "Objectif"} ${euros(w.goal)}`}
                  </span>
                </li>
              ))}
            </ul>
            {r.rest !== null && (
              <p className="mt-4 text-sm" data-rest>
                {r.restPerDay === null ? (
                  r.daysLeft ? (
                    <strong>L&apos;objectif du mois {r.restPast ? "était déjà" : "est"} atteint.</strong>
                  ) : (
                    <>
                      Mois fini, écart à l&apos;objectif : <strong className="num">{euros(minus("0", r.rest))}</strong>.
                    </>
                  )
                ) : (
                  <>
                    {r.restPast ? "Il restait à faire" : "Reste à faire"} à partir du {dayLabel(r.restFrom)} :{" "}
                    <strong className="num">{euros(r.rest)}</strong> en {pluriel(r.daysLeft, "jour")}, soit{" "}
                    <strong className="num">{euros(r.restPerDay)}</strong> par jour.
                  </>
                )}
              </p>
            )}
          </Card>
        </>
      )}
      <Provenance source={r.source}>
        {r.payroll && "Masse salariale estimée d'après le planning, la pointeuse et les contrats."}
      </Provenance>
    </ObjectifShell>
  );
}
