import { DATA_STATUS_LABEL, Money, figureChange, formatEUR, type DataStatus, type Figure, type Reliability } from "@/lib/finance";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { fmtMinutes } from "@/lib/team/clock";

const STATUS_TONE: Record<DataStatus, "success" | "info" | "warning" | "accent" | "neutral" | "danger"> = {
  real_validated: "success",
  real_unvalidated: "info",
  provisional: "warning",
  estimated: "accent",
  forecast: "neutral",
  missing: "danger",
};
const RELIABILITY_LABEL: Record<Reliability, string> = { high: "élevée", medium: "moyenne", low: "faible", none: "aucune" };

export function StatusBadge({ status }: { status: DataStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{DATA_STATUS_LABEL[status]}</Badge>;
}

export function formatFigure(f: Figure): string {
  if (f.value === null) return "—";
  switch (f.unit) {
    case "EUR":
    case "EUR_per_cover":
      return formatEUR(Money.of(f.value));
    case "percent":
      return `${f.value.replace(".", ",")} %`;
    case "count":
      return Number(f.value).toLocaleString("fr-FR");
    case "minutes":
      return fmtMinutes(Number(f.value));
  }
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "jamais");
const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Ligne « N-1 » ou « N-2 » : la même période un ou deux ans avant, avec l'évolution ; « Donnée manquante » si elle n'est pas connue. */
function Compare({ label, figure, previous, lowerIsBetter }: { label: string; figure: Figure; previous: Figure; lowerIsBetter: boolean }) {
  const c = figureChange(figure, previous);
  const good = lowerIsBetter ? "down" : "up";
  const attrs = label === "N-2" ? { "data-year-minus-2": "" } : { "data-last-year": "" };
  return (
    <p className="mt-1 text-[11px] text-muted" {...attrs} title={`${label === "N-1" ? "Même période un an avant" : label === "N-2" ? "Même période deux ans avant" : "Période de comparaison"} : ${fmtDay(previous.period.from)} → ${fmtDay(previous.period.to)}`}>
      {label} : {previous.value === null ? "Donnée manquante" : formatFigure(previous)}
      {c.text && <span className={cn("num ml-1 font-medium", c.direction === good ? "text-success" : c.direction && c.direction !== "flat" ? "text-danger" : "")}>({c.text})</span>}
    </p>
  );
}

/** Carte KPI traçable : valeur + statut + panneau « D'où vient ce chiffre ? ». */
/**
 * `previous` : même période un an avant (N-1) ; `previous2` : deux ans avant (N-2, FIN-COMPARE-002) ;
 * `lowerIsBetter` pour une charge ou un ratio de coût (une baisse s'affiche en vert).
 */
export function FigureCard({ figure, emphasis = false, previous, previous2, lowerIsBetter = false, previousLabel = "N-1" }: { figure: Figure; emphasis?: boolean; previous?: Figure; previous2?: Figure; lowerIsBetter?: boolean; previousLabel?: string }) {
  const negative = figure.value?.startsWith("-");
  return (
    <article className={cn("fade-in flex flex-col rounded-[var(--radius-card)] border bg-surface p-4", emphasis ? "border-accent/40 shadow-[0_0_40px_-20px_var(--accent)]" : "border-border")} data-figure={figure.key}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-xs font-medium text-muted">{figure.label}</h3>
        {figure.isDemo && <Badge tone="demo" title="Donnée de démonstration fictive">DÉMO</Badge>}
      </div>
      <p className={cn("num mt-2 text-2xl font-semibold tracking-tight", figure.value === null ? "text-muted" : negative ? "text-danger" : "text-fg")} data-value>
        {formatFigure(figure)}
      </p>
      {previous && <Compare label={previousLabel} figure={figure} previous={previous} lowerIsBetter={lowerIsBetter} />}
      {previous2 && <Compare label="N-2" figure={figure} previous={previous2} lowerIsBetter={lowerIsBetter} />}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StatusBadge status={figure.status} />
        <span className="text-[11px] text-muted">Fiabilité {RELIABILITY_LABEL[figure.reliability]}</span>
      </div>
      {figure.warnings.length > 0 && figure.warnings[0] && (
        <p className="mt-2 text-[11px] leading-snug text-warning">{figure.warnings[0]}</p>
      )}
      <details className="group mt-3 border-t border-border pt-2 text-[11px] text-muted">
        <summary className="select-none text-accent hover:underline">D&apos;où vient ce chiffre ?</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="font-medium text-fg/80">Formule</dt><dd>{figure.formula}</dd>
          <dt className="font-medium text-fg/80">Sources</dt><dd>{figure.sources.join(" ; ")}</dd>
          <dt className="font-medium text-fg/80">Période</dt><dd>{fmtDay(figure.period.from)} → {fmtDay(figure.period.to)}</dd>
          <dt className="font-medium text-fg/80">Dernier import</dt><dd>{fmtDate(figure.lastSyncAt)}</dd>
          <dt className="font-medium text-fg/80">Calculé le</dt><dd>{fmtDate(figure.computedAt)}</dd>
          <dt className="font-medium text-fg/80">Validation</dt><dd>{figure.validation === "validated" ? "Validé" : figure.validation === "not_validated" ? "Non validé" : "Sans objet"}</dd>
          <dt className="font-medium text-fg/80">Justificatifs</dt><dd>{figure.evidence.length ? `${figure.evidence.length} pièce(s)` : "aucun"}</dd>
          {figure.warnings.length > 1 && (<><dt className="font-medium text-fg/80">Alertes</dt><dd><ul className="list-disc pl-4">{figure.warnings.map((w) => <li key={w}>{w}</li>)}</ul></dd></>)}
        </dl>
      </details>
    </article>
  );
}

/** KPI dont la source n'est pas encore connectée : affiché comme manquant, jamais inventé. */
export function MissingFigureCard({ label, reason, href }: { label: string; reason: string; href?: string }) {
  return (
    <article className="flex flex-col rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface/40 p-4">
      <h3 className="text-xs font-medium text-muted">{label}</h3>
      <p className="mt-2 text-2xl font-semibold text-muted/60">—</p>
      <div className="mt-2"><StatusBadge status="missing" /></div>
      <p className="mt-2 text-[11px] text-muted">{reason}{href && <> · <a className="text-accent hover:underline" href={href}>Voir</a></>}</p>
    </article>
  );
}

/** Valeur d'une Figure en ligne (tableaux) : « Donnée manquante » si absente, formule et avertissements au survol. */
export function FigureInline({ figure, prefix = "" }: { figure: Figure; prefix?: string }) {
  const title = [figure.formula, ...figure.warnings].join(" · ");
  if (figure.value === null) return <span className="text-xs text-muted" title={title} data-figure={figure.key}>Donnée manquante</span>;
  return <span className="num" title={title} data-figure={figure.key}>{prefix}{formatFigure(figure)}<span className="ml-1 text-[10px] text-muted">estim.</span></span>;
}
