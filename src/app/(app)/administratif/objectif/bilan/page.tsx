import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import { cesure } from "@/lib/format/cesure";
import { FileText } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  cents,
  dayLabel,
  euros,
  isNegative,
  monthName,
  monthTitle,
  ofMonth,
  percent,
  rangeLabel,
  shiftMonth,
  signedPercent,
  thousands,
  whole,
  monthPeriod,
} from "@/lib/administratif/objectives";
import { periodKpis } from "@/lib/administratif/objective-pdf";
import { monthReview, type MonthReview } from "@/lib/services/administratif/administratif-objectifs";
import { objectiveSendingSettings } from "@/lib/services/administratif/administratif-objectifs-envois";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { linkButton } from "../../link-button";
import { mailPdfAction } from "../actions";
import { OneClick } from "../mail-button";
import { BarList, GapChart, Insights, KpiRow, NoSales, ObjectifShell, PeriodNav, Provenance } from "../parts";
import { shownMonth } from "../periods";
import { Sendings } from "../sendings";

export const metadata: Metadata = { title: "Administratif · Bilan du mois" };

function Hero({ r }: { r: MonthReview }) {
  const { goal, sales } = r.totals;
  const under = r.pctGap !== null && isNegative(r.pctGap);
  return (
    <section
      className="mb-5 flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[var(--radius-card)] bg-navy p-5 text-white sm:p-6"
      data-bilan-hero
    >
      <div>
        <p className="num text-4xl font-extrabold tracking-[-0.02em] sm:text-5xl">
          {r.pctGap === null ? euros(sales) : signedPercent(r.pctGap)}
        </p>
        <p className="mt-1 text-sm text-white/85">
          {r.pctGap === null ? "de ventes, sans objectif fixé" : under ? "sous l'objectif" : "au-dessus de l'objectif"}
        </p>
      </div>
      <p className="min-w-0 flex-1 basis-72 text-sm leading-relaxed sm:text-base">
        {goal !== null && `${euros(sales)} réalisés pour ${euros(goal)} visés. `}
        {r.partial &&
          r.until &&
          `${monthPeriod(r.month).to < todayParis() ? "Ventes de la fin du mois pas encore reçues" : "Mois pas fini"} : ventes et objectif s'arrêtent au ${dayLabel(r.until)}. `}
        {r.yearGrowth === null
          ? `Comparaison avec ${monthTitle(shiftMonth(r.month, -12))} : donnée manquante.`
          : `C'est ${signedPercent(r.yearGrowth)} sur ${r.partial ? "les mêmes jours de semaine, un an avant" : monthTitle(shiftMonth(r.month, -12))}.`}
      </p>
    </section>
  );
}

/** Deux séries, réalisé et objectif, côte à côte : valeurs écrites, légende, une seule échelle. */
function MonthsChart({ r }: { r: MonthReview }) {
  const top = Math.max(1, ...r.history.flatMap((h) => [Number(h.sales ?? 0), Number(h.goal ?? 0)]));
  const bar = (v: string | null, className: string, label: string) =>
    v !== null && (
      <span
        className="flex h-full w-full max-w-12 flex-col items-center justify-end gap-1"
        title={`${label} : ${euros(v)}`}
      >
        <span className="num text-xs font-semibold tracking-tight max-sm:tracking-tighter max-[359px]:text-[0.6875rem]">
          {thousands(v)}
        </span>
        <span className={`w-full rounded-t ${className}`} style={{ height: `${(Number(v) / top) * 85}%` }} />
      </span>
    );
  return (
    <>
      <ul className="mb-3 flex gap-4 text-sm" aria-label="Légende">
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-sm bg-[var(--mod-administratif)]" aria-hidden />
          Réalisé
        </li>
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-sm bg-border-strong" aria-hidden />
          Objectif
        </li>
      </ul>
      <ol className="flex h-52 gap-2 border-b border-border-strong sm:gap-4" data-months-chart>
        {r.history.map((h) => (
          <li key={h.month} className="flex min-w-0 flex-1 items-end justify-center gap-1">
            {bar(h.sales, "bg-[var(--mod-administratif)]", `${monthTitle(h.month)}, réalisé`)}
            {bar(h.goal, "bg-border-strong", `${monthTitle(h.month)}, objectif`)}
            {h.sales === null && h.goal === null && (
              <span className="pb-2 text-center text-xs text-muted">Donnée manquante</span>
            )}
          </li>
        ))}
      </ol>
      <ol className="mt-1.5 flex gap-2 sm:gap-4" aria-hidden>
        {r.history.map((h) => (
          <li key={h.month} className="min-w-0 flex-1 text-center text-xs text-muted">
            {cesure(monthName(h.month))}
            {h.until ? <span className="block">au {Number(h.until.slice(8))}</span> : null}
            {h.sales === null && h.goal !== null ? <span className="block">objectif</span> : null}
          </li>
        ))}
      </ol>
    </>
  );
}

const Fact = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <dt className="text-sm text-muted">{label}</dt>
    <dd className={value === null ? "text-sm text-muted" : "num text-lg font-semibold"}>
      {value ?? "Donnée manquante"}
    </dd>
  </div>
);

/** Objectif et analyses › Bilan du mois (v0.805) : le mois fini, pourquoi, et le lien avec le mois d'avant et le suivant. */
export default async function BilanPage({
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
  const month = shownMonth(sp.mois, shiftMonth(today.slice(0, 7), -1));
  const [r, sendings] = await Promise.all([
    monthReview(s.ctx, est.id, month, today),
    objectiveSendingSettings(s.ctx, est.id),
  ]);
  const money = hasPermission(s.ctx, "finance.view");
  const link = (m: string) => `/administratif/objectif/bilan?e=${est.id}&mois=${m}`;
  const pdf = `/administratif/objectif/bilan/pdf?e=${est.id}&mois=${month}`;
  const next = shiftMonth(month, 1);
  const goalNext = r.history[3]!.goal;
  return (
    <ObjectifShell
      tab="/bilan"
      description="Le mois expliqué tout seul, avec un document prêt pour la réunion."
      est={est}
      ests={scope.establishments}
      actions={
        r.until && (
          <>
            <OneClick
              action={mailPdfAction}
              hidden={{ establishmentId: est.id, kind: "bilan", at: month }}
              label="Recevoir par e-mail"
              pendingLabel="Envoi…"
              icon
            />
            {money && (
              <a href={`${pdf}&equipe=1`} target="_blank" rel="noopener" className={linkButton()}>
                <FileText className="h-4 w-4" aria-hidden />
                Version équipe
              </a>
            )}
            <a href={pdf} target="_blank" rel="noopener" className={linkButton("primary")}>
              <FileText className="h-4 w-4" aria-hidden />
              Bilan (PDF)
            </a>
          </>
        )
      }
    >
      <PeriodNav
        title={`Bilan ${ofMonth(month)} ${month.slice(0, 4)}`}
        before={{ href: link(shiftMonth(month, -1)), label: `Mois d'avant : ${monthTitle(shiftMonth(month, -1))}` }}
        after={next <= today.slice(0, 7) ? { href: link(next), label: `Mois d'après : ${monthTitle(next)}` } : null}
      />
      {!r.until ? (
        <NoSales
          canConnect={hasPermission(s.ctx, "connect.manage")}
          last={r.source.through ? { through: r.source.through, href: link(r.source.through.slice(0, 7)) } : null}
        />
      ) : (
        <>
          <Hero r={r} />
          <KpiRow list={periodKpis(r, !money)} />
          <div className="mt-5 grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card>
              <CardTitle>Écart à l&apos;objectif de chaque semaine</CardTitle>
              {r.totals.goal === null ? (
                <p className="text-sm text-muted">Aucun objectif n&apos;était fixé pour {monthTitle(month)}.</p>
              ) : (
                <GapChart
                  label="Écart à l'objectif de chaque semaine"
                  rows={r.weeks.map((w) => ({ label: rangeLabel(w.from, w.to), gap: w.totals.gap }))}
                />
              )}
            </Card>
            <Card>
              <CardTitle>Pourquoi</CardTitle>
              {r.insights.length ? (
                <Insights list={r.insights} />
              ) : (
                <p className="text-sm text-muted">
                  Il faut un objectif et les couverts de la caisse pour expliquer l&apos;écart.
                </p>
              )}
            </Card>
          </div>
          <div className="mt-5 grid items-stretch gap-5 xl:grid-cols-2">
            <Card>
              <CardTitle>Du mois dernier au mois prochain (k€ TTC)</CardTitle>
              <MonthsChart r={r} />
              <p className="mt-3 text-sm text-muted">
                {r.previousGrowth !== null &&
                  `${signedPercent(r.previousGrowth)} de ventes sur ${monthName(shiftMonth(month, -1))}. `}
                {r.previousFrom &&
                  `Ventes ${ofMonth(shiftMonth(month, -1))} importées à partir du ${dayLabel(r.previousFrom)} : pas de comparaison. `}
                {goalNext === null
                  ? `L'objectif ${ofMonth(next)} reste à fixer.`
                  : r.nextGrowth === null
                    ? `Objectif ${ofMonth(next)} : ${euros(goalNext)}.`
                    : `Objectif ${ofMonth(next)} : ${euros(goalNext)}, ${signedPercent(r.nextGrowth)}.`}
              </p>
            </Card>
            <Card>
              <CardTitle>Ce qui se vend (TTC)</CardTitle>
              {r.categories.length ? (
                <BarList
                  rows={r.categories.map((c) => ({
                    label: c.label,
                    value: c.ttc,
                    text: euros(c.ttc),
                    hint: percent(c.share, 0),
                  }))}
                />
              ) : (
                <p className="text-sm text-muted">Donnée manquante : la caisse ne donne pas les catégories de vente.</p>
              )}
            </Card>
          </div>
          <PhoneFold label="L'équipe" className="max-sm:mt-5">
            <Card className="sm:mt-5">
              <CardTitle>L&apos;équipe</CardTitle>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {money && (
                  <>
                    <Fact
                      label="Heures travaillées"
                      value={r.payroll?.minutes ? `${whole(Math.round(r.payroll.minutes / 60))} h` : null}
                    />
                    <Fact
                      label="Ventes HT par heure"
                      value={r.payroll?.salesPerHour ? cents(r.payroll.salesPerHour) : null}
                    />
                  </>
                )}
                <Fact
                  label="Avis 5 étoiles"
                  value={r.team.reviews ? `${r.team.reviews.five} sur ${r.team.reviews.all}` : null}
                />
                <Fact
                  label="Plannings signés"
                  value={r.team.plannings ? `${r.team.plannings.signed} sur ${r.team.plannings.sent}` : null}
                />
                <Fact
                  label="Note moyenne du QCM"
                  value={r.team.quiz ? `${r.team.quiz.replace(".", ",").replace(/,0$/, "")} / 20` : null}
                />
              </dl>
            </Card>
          </PhoneFold>
        </>
      )}
      <PhoneFold label="Envoi automatique par e-mail" className="max-sm:mt-3">
        <Sendings s={sendings} establishmentId={est.id} canConnect={hasPermission(s.ctx, "connect.manage")} />
      </PhoneFold>
      <Provenance source={r.source}>
        {r.payroll && "Masse salariale estimée d'après le planning, la pointeuse, les contrats et les charges connues."}
      </Provenance>
    </ObjectifShell>
  );
}
