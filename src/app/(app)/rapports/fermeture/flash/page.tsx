import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { StatusBadge } from "@/components/finance/figure";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { requirePage } from "@/lib/auth/session";
import type { Figure } from "@/lib/finance";
import { IN_PROGRESS_WARNING, closingValue, frDay } from "@/lib/reports/closing";
import { ReportError, closingFlashPreview } from "@/lib/services/finance/closing-report";
import { closingQuery } from "../query";

export const metadata: Metadata = { title: "Aperçu du Flash de fermeture" };

const reliability = { high: "élevée", medium: "moyenne", low: "faible", none: "aucune" };

function FlashFigure({ figure }: { figure: Figure }) {
  return (
    <li className="py-3" data-flash-figure={figure.key}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 text-sm font-medium">{figure.label}</p>
        <p className={`num text-right text-sm ${figure.value === null ? "text-muted" : "font-semibold"}`}>
          {closingValue(figure)}
        </p>
      </div>
      {figure.value !== null && (
        <div className="mt-1">
          <StatusBadge status={figure.status} />
        </div>
      )}
      {figure.value === null && figure.warnings[0] && <p className="mt-1 text-xs text-muted">{figure.warnings[0]}</p>}
      <details className="group mt-1 text-xs text-muted">
        <summary className="inline-flex min-h-11 items-center gap-1 font-medium text-accent hover:underline lg:min-h-8">
          <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden />
          Source du chiffre
          <span className="sr-only"> · {figure.label}</span>
        </summary>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-surface-2 p-3">
          <dt className="font-semibold">Source</dt>
          <dd>{figure.sources.join(", ")}</dd>
          <dt className="font-semibold">Calcul</dt>
          <dd>{figure.formula}</dd>
          <dt className="font-semibold">Journée</dt>
          <dd>{frDay(figure.period.from)}</dd>
          <dt className="font-semibold">Fiabilité</dt>
          <dd>{reliability[figure.reliability]}</dd>
        </dl>
        {figure.warnings.length > (figure.value === null ? 1 : 0) && (
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {figure.warnings.slice(figure.value === null ? 1 : 0).map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </details>
    </li>
  );
}

export default async function ClosingFlashPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ctx } = await requirePage("dashboard.view");
  const query = await closingQuery(ctx, await searchParams);
  let unavailable = "Aucun établissement accessible";
  const preview = query.establishmentId
    ? await closingFlashPreview(ctx, query.establishmentId, query.day).catch((error: unknown) => {
        if (!(error instanceof ReportError)) throw error;
        unavailable = error.message;
        return null;
      })
    : null;

  return (
    <>
      <PageHeader
        title="Aperçu du Flash de fermeture"
        description={preview && `${preview.establishment.name} · ${preview.label}`}
        actions={
          <Link href={`/rapports/fermeture?${query.qs}`} className={`${buttonClass("secondary")} min-h-11`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Rapport de fermeture
          </Link>
        }
      />
      {query.invalidDay && (
        <p className="mb-3 text-xs text-warning">Date invalide ou future. L&apos;aperçu affiche la journée en cours.</p>
      )}
      {!preview ? (
        <EmptyState title={unavailable} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Aperçu en lecture seule, calculé à l&apos;ouverture à partir des données accessibles pour cette journée.
          </p>
          {preview.isDemo && (
            <Alert tone="demo" title="Organisation de démonstration">
              Données fictives.
            </Alert>
          )}
          {preview.inProgress && <Alert tone="warning" title={IN_PROGRESS_WARNING} />}
          {preview.sections.length > 0 ? (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {preview.sections.map((section) => (
                <Card key={section.code} data-flash-section={section.code}>
                  <CardTitle>{section.title}</CardTitle>
                  <ul className="divide-y divide-border">
                    {section.figures.map((figure) => (
                      <FlashFigure key={figure.key} figure={figure} />
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState title="Aucun indicateur accessible pour cette journée" />
          )}
        </div>
      )}
    </>
  );
}
