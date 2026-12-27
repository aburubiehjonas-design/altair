/** Ma fiche Google : état de la lecture et tuiles de chiffres. */
import { pourquoiManque } from "@/lib/help/manques";
import { LienIci } from "@/components/ui/lien-ici";
import { googleReadingProblems, type FicheKpi } from "@/lib/services/marketing/google-fiche";
import { formatFigure } from "@/components/finance/figure";
import { Alert } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { dec, fmtAt, frDate, type Fiche } from "./fiche-commun";

function Trend({ pct }: { pct: number | null }) {
  if (pct === null) return null;
  const tone = pct > 0 ? "text-success" : pct < 0 ? "text-danger" : "text-muted";
  return (
    <span className={`ml-1.5 text-xs font-semibold ${tone}`} title="Par rapport aux 28 jours précédents">
      {pct > 0 ? "+" : ""}
      {pct} %
    </span>
  );
}

/** Tuile KPI : valeur de la Figure ou « Donnée manquante » avec son motif. */
function Kpi({ k }: { k: FicheKpi }) {
  const f = k.figure;
  return (
    <div
      className="rounded-xl border border-border bg-surface p-4"
      data-figure={f.key}
      title={`${f.formula} · Source : ${f.sources.join(", ")}`}
    >
      <p className="text-xs text-muted">{f.label}</p>
      {f.value === null ? (
        <p data-manque={pourquoiManque(f)} className="mt-1 text-sm font-semibold text-muted">
          Donnée manquante
        </p>
      ) : (
        <p className="num mt-1 text-2xl font-bold tracking-tight">
          {formatFigure(f)}
          <Trend pct={k.trend} />
        </p>
      )}
    </div>
  );
}

export function EtatLecture({
  f,
  problems,
}: {
  f: Fiche;
  problems: Awaited<ReturnType<typeof googleReadingProblems>>;
}) {
  return (
    <>
      {!f.insights && !problems.length && (
        <div className="mb-4" data-fiche-waiting>
          <Alert tone={f.insightsError ? "warning" : "info"} title={f.missingReason}>
            {!f.location ? (
              <LienIci href="/administration/connexions" className="underline">
                Relier ma fiche Google
              </LienIci>
            ) : (
              "Les vues, appels, itinéraires et recherches s'afficheront ici dès la première lecture chez Google. Les avis ci-dessous sont déjà à jour."
            )}
          </Alert>
        </div>
      )}
      {f.staleReason && !problems.length && (
        <div className="mb-4" data-fiche-stale>
          <Alert tone="warning" title="Les chiffres de la fiche ne sont plus relevés">
            {f.staleReason} Ceux ci-dessous datent du {fmtAt(f.insights!.fetchedAt)}. ALTAIR réessaie tout seul.
          </Alert>
        </div>
      )}
      {f.insights && (
        <p className="mb-3 text-xs text-muted">
          Chiffres Google sur 28 jours, jusqu&apos;au {frDate(f.perfEnd!)} (relevés le {fmtAt(f.insights.fetchedAt)}).
          Évolution comparée aux 28 jours d&apos;avant.
        </p>
      )}
    </>
  );
}

export function ChiffresFiche({ f, linked }: { f: Fiche; linked: boolean }) {
  const { rating, counter: c } = f;
  return (
    <section
      aria-label="Chiffres de la fiche"
      className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 md:grid-cols-3 xl:grid-cols-7"
    >
      <div className="rounded-xl border border-accent/40 bg-surface p-4" data-fiche-rating>
        <p className="text-xs text-muted">Note Google</p>
        {rating ? (
          <p className="num mt-1 text-2xl font-bold tracking-tight">
            {dec(c?.shown ?? Math.round(rating.average * 10) / 10)}
            <span className="ml-1 text-sm font-medium text-muted">/ 5 · {nombre(rating.total)} avis</span>
          </p>
        ) : (
          <p data-manque="Aucun avis Google enregistré." className="mt-1 text-sm font-semibold text-muted">
            Donnée manquante
          </p>
        )}
      </div>
      {linked && f.kpis.map((k) => <Kpi key={k.figure.key} k={k} />)}
    </section>
  );
}
