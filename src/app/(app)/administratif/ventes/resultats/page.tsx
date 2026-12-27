import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, Lightbulb } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { fmtMark, noAnswerLabel, quizDayLabel } from "@/lib/administratif/sales-steps";
import { quizResults, type QuizResults } from "@/lib/services/administratif/administratif-qcm";
import { Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { monthLabel } from "@/lib/team/inspection-pack";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { linkButton } from "../../link-button";
import { VentesShell } from "../ventes-shell";

export const metadata: Metadata = { title: "Administratif · Résultats des QCM" };
const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function Tile({
  label,
  value,
  sub,
  badge,
}: {
  label: string;
  value: string;
  sub: string | null;
  badge?: React.ReactNode;
}) {
  return (
    <Card>
      <p className="text-sm text-muted">{label}</p>
      <p className="num mt-1 break-words text-2xl font-bold tracking-[-0.02em]">{value}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        {sub}
        {badge}
      </p>
    </Card>
  );
}

/** Moyenne de l'équipe aux derniers QCM : une seule série, la valeur écrite sur chaque barre, le QCM affiché en foncé. */
function Chart({ series }: { series: QuizResults["series"] }) {
  return (
    <Card>
      <CardTitle>Moyenne de l&apos;équipe, sur 20</CardTitle>
      <ol className="flex h-48 items-end gap-2 border-b border-border-strong" data-quiz-chart>
        {series.map((x, i) => (
          <li
            key={x.day}
            title={`${quizDayLabel(x.day)} : ${fmtMark(x.average)} sur 20`}
            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
          >
            <span className="num text-xs font-semibold">{fmtMark(x.average)}</span>
            <span
              className={cn(
                "w-full max-w-8 rounded-t bg-[var(--mod-administratif)]",
                i < series.length - 1 && "opacity-45",
              )}
              style={{ height: `${x.average * 4.25}%` }}
            />
          </li>
        ))}
      </ol>
      <ol className="mt-1.5 flex gap-2" aria-hidden>
        {series.map((x) => (
          <li key={x.day} className="num min-w-0 flex-1 text-center text-xs tracking-tighter text-muted">
            {short(x.day)}
          </li>
        ))}
      </ol>
      {series.length > 1 && (
        <p className="mt-3 text-sm text-muted">
          {series[0]!.average === series[series.length - 1]!.average
            ? `Même moyenne au premier et au dernier de ces ${series.length} QCM.`
            : `De ${fmtMark(series[0]!.average)} à ${fmtMark(series[series.length - 1]!.average)} en ${series.length} QCM.`}
        </p>
      )}
    </Card>
  );
}

/** Tous les QCM gardés, par mois : flèche après flèche, un QCM quotidien d'il y a six mois demandait 180 touches (C05-147). */
function PastQuizzes({ days, shown, link }: { days: readonly string[]; shown: string; link: (day: string) => string }) {
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  return (
    <details className="rounded-[var(--radius-card)] border border-border bg-surface" data-past-quizzes>
      <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 font-semibold">
        Tous les QCM gardés ({days.length})
      </summary>
      <dl className="divide-y divide-border border-t border-border">
        {months.map((month) => (
          <div key={month} className="px-4 py-2">
            <dt className="text-sm text-muted">{monthLabel(month)}</dt>
            <dd className="mt-1 flex flex-wrap gap-2">
              {days
                .filter((d) => d.startsWith(month))
                .map((d) => (
                  <Link
                    key={d}
                    href={link(d)}
                    prefetch={false}
                    aria-label={`QCM du ${quizDayLabel(d)}`}
                    aria-current={d === shown ? "page" : undefined}
                    className={cn(
                      "num grid h-11 min-w-11 place-items-center rounded-btn border px-2 text-sm hover:bg-surface-2",
                      d === shown ? "border-border-strong bg-surface-2 font-semibold" : "border-border",
                    )}
                  >
                    {short(d)}
                  </Link>
                ))}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Administratif › Étapes de vente › Résultats (v0.804) : notes du QCM, direction seulement. */
export default async function ResultatsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const { days, result: r } = await quizResults(s.ctx, est.id, isCalendarDay(sp.jour) ? sp.jour : null);
  const at = r ? days.indexOf(r.day) : -1;
  // « Étapes » et « QCM » demandent le droit Administratif : pas d'onglet vers un refus (C08-081).
  const canSteps = lienOuvrable(s.ctx, "/administratif/ventes/qcm") !== null;
  const link = (day: string) => `/administratif/ventes/resultats?e=${est.id}&jour=${day}`;
  const nav = (day: string | undefined, label: string, I: typeof ChevronLeft) =>
    day ? (
      <Link
        href={link(day)}
        aria-label={label}
        className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface hover:border-border-strong hover:bg-surface-2"
      >
        <I className="h-4 w-4" aria-hidden />
      </Link>
    ) : null;
  const diff =
    r?.average != null && r.averageBefore !== null ? Math.round((r.average - r.averageBefore) * 10) / 10 : null;
  return (
    <VentesShell
      tab="/resultats"
      description={
        r ? `QCM du ${quizDayLabel(r.day)}. Visible par la direction seulement.` : "Visible par la direction seulement."
      }
      est={est}
      ests={scope.establishments}
      steps={canSteps}
      quiz={canSteps}
      results
      actions={
        r && (
          <>
            {nav(days[at + 1], "QCM précédent", ChevronLeft)}
            {nav(days[at - 1], "QCM suivant", ChevronRight)}
            <a
              href={`/administratif/ventes/resultats/pdf?e=${est.id}&jour=${r.day}`}
              target="_blank"
              rel="noopener"
              className={linkButton()}
            >
              <Download className="h-4 w-4" aria-hidden />
              Exporter (PDF)
            </a>
          </>
        )
      }
    >
      {!r ? (
        <EmptyState
          title="Pas encore de résultat"
          action={
            canSteps && (
              <Link href={`/administratif/ventes/qcm?e=${est.id}`} className={linkButton("primary")}>
                Préparer le QCM
              </Link>
            )
          }
        >
          Les notes arrivent ici dès qu&apos;un salarié a répondu dans Mon espace.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Tile
              label="Moyenne de l'équipe"
              value={r.average === null ? "Donnée manquante" : `${fmtMark(r.average)} / 20`}
              sub={
                r.average === null
                  ? "Personne n'a encore répondu"
                  : r.averageBefore === null
                    ? "Premier QCM"
                    : `${fmtMark(r.averageBefore)} au QCM d'avant`
              }
              badge={
                diff ? (
                  <Badge tone={diff > 0 ? "success" : "warning"}>
                    {diff > 0 ? "+" : "−"}
                    {fmtMark(Math.abs(diff))}
                  </Badge>
                ) : null
              }
            />
            <Tile
              label="Réponses"
              value={`${r.answers} sur ${r.expected}`}
              sub={
                r.expected === 0
                  ? "Aucun salarié n'a encore pu l'ouvrir"
                  : r.answers < r.expected
                    ? `${pluriel(r.expected - r.answers, "salarié")} sans réponse`
                    : r.rows.some((x) => x.waiting)
                      ? "Tous ceux qui pouvaient l'ouvrir ont répondu"
                      : "Tout le monde a répondu"
              }
            />
            <Tile
              label="Étape à revoir"
              value={r.toReview?.step ?? (r.answers ? "Aucune" : "Donnée manquante")}
              sub={
                r.toReview
                  ? `${pluriel(r.toReview.people, "personne s'est trompée", "personnes se sont trompées")}, à revoir au brief`
                  : null
              }
            />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
              <h2 className="px-4 py-3 text-lead font-semibold">Par salarié</h2>
              <ul className="divide-y divide-border border-t border-border">
                {r.rows.map((x) => (
                  <li
                    key={x.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3 sm:grid-cols-[minmax(0,1.2fr)_7rem_6rem_minmax(0,1fr)]"
                    data-quiz-row={x.name}
                  >
                    <span className="min-w-0">
                      <span className="block break-words font-semibold">{x.name}</span>
                      {x.position && <span className="block text-sm text-muted">{x.position}</span>}
                    </span>
                    <span className="num text-right">
                      {x.mark === null ? (
                        <span className="text-sm text-muted">{noAnswerLabel(x.waiting)}</span>
                      ) : (
                        <strong className="text-lg">{fmtMark(x.mark)} / 20</strong>
                      )}
                    </span>
                    <span className="num text-sm text-muted sm:text-right">
                      {x.before === null ? "" : `Avant : ${fmtMark(x.before)}`}
                    </span>
                    <span className="text-sm max-sm:col-span-2">
                      {x.review.length > 0 && (
                        <>
                          <span className="text-muted">À revoir : </span>
                          {x.review.join(", ")}
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {canSteps && r.rows.some((x) => x.waiting === "envoi") && (
                <p className="border-t border-border px-4 py-1.5 text-sm">
                  <Link
                    href={`/administratif/ventes/qcm?e=${est.id}#information`}
                    className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline"
                  >
                    Envoyer l&apos;information aux salariés
                  </Link>
                </p>
              )}
            </section>
            {r.series.length > 0 && <Chart series={r.series} />}
          </div>
          {days.length > 2 && <PastQuizzes days={days} shown={r.day} link={link} />}
          <Card className="flex gap-3">
            <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mod-administratif)]" aria-hidden />
            <p className="text-sm">
              <strong>Pour progresser.</strong>{" "}
              {!r.coming
                ? ""
                : r.toReview?.next
                  ? `Le prochain QCM reprend plus de questions sur «\u00a0${r.toReview.step}\u00a0». `
                  : "Le prochain QCM reprend toutes les étapes. "}
              La note aide à former : elle ne décide jamais seule d&apos;une prime ou d&apos;une sanction. Elle
              s&apos;efface après 12 mois.
            </p>
          </Card>
        </div>
      )}
    </VentesShell>
  );
}
