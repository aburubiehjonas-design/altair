import {
  DATA_STATUS_LABEL,
  Money,
  figureChange,
  quelleComparaison,
  formatEUR,
  type DataStatus,
  type Figure,
  type Reliability,
} from "@/lib/finance";
import { Badge } from "@/components/ui/primitives";
import { ArrowDownRight, ArrowUpRight, ChevronRight, Minus } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { fmtMinutes } from "@/lib/team/clock";
import { plainFigure } from "@/lib/help/figure-terms";
import { pourquoiManque } from "@/lib/help/manques";
import { pluriel } from "@/lib/format/pluriel";

const STATUS_TONE: Record<DataStatus, "success" | "info" | "warning" | "accent" | "neutral" | "danger"> = {
  real_validated: "success",
  real_unvalidated: "info",
  provisional: "warning",
  estimated: "accent",
  forecast: "neutral",
  missing: "danger",
};
const RELIABILITY_LABEL: Record<Reliability, string> = {
  high: "élevée",
  medium: "moyenne",
  low: "faible",
  none: "aucune",
};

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
      return `${f.value.replace(".", ",").replace(/^-/, "−")} %`;
    case "count": {
      // Les décimales données sont gardées : une note « 3.0 » s'affiche « 3,0 », pas « 3 » (tour 5 Marketing).
      // Une quantité au millième (« 1008.000 », « 1.250 ») perd ses zéros inutiles : « 1 008,000 » se lisait comme un million.
      const [int, brut] = f.value.split(".");
      const dec = brut?.length === 3 ? brut.replace(/0+$/, "") : brut;
      const n = Number(int).toLocaleString("fr-FR");
      return dec ? `${n},${dec}` : n;
    }
    case "minutes":
      return fmtMinutes(Number(f.value));
  }
}

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })
    : "jamais";
const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Ligne « N-1 » ou « N-2 » : la même période un ou deux ans avant, avec l'évolution ; « Donnée manquante » si elle n'est pas connue. */
function Compare({
  label,
  figure,
  previous,
  lowerIsBetter,
  second = false,
  compact = false,
  incomplete = false,
}: {
  label: string;
  figure: Figure;
  previous: Figure;
  lowerIsBetter: boolean;
  second?: boolean;
  compact?: boolean;
  incomplete?: boolean;
}) {
  const c = figureChange(figure, previous);
  const good = lowerIsBetter ? "down" : "up";
  const attrs = second ? { "data-year-minus-2": "" } : { "data-last-year": "" };
  const tone =
    c.direction === good && !incomplete
      ? "bg-success/12 text-success"
      : c.direction && c.direction !== "flat" && c.direction !== good
        ? "bg-danger/12 text-danger"
        : "bg-surface-3 text-muted";
  const Arrow = c.direction === "up" ? ArrowUpRight : c.direction === "down" ? ArrowDownRight : Minus;
  return (
    <p
      className={cn(
        "num text-xs leading-5 text-muted [&>span]:ml-2",
        compact && "max-sm:text-xs max-sm:[&>span]:ml-0 max-sm:[&>span]:flex max-sm:[&>span]:w-fit",
      )}
      {...attrs}
      title={`${quelleComparaison(figure.period.from, previous.period.from)} : ${fmtDay(previous.period.from)} → ${fmtDay(previous.period.to)}`}
    >
      {label} : {previous.value === null ? "Donnée manquante" : formatFigure(previous)}
      {c.text && (
        <span
          className={cn(
            "num inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold leading-4",
            tone,
          )}
        >
          <Arrow className="h-3.5 w-3.5" aria-hidden />
          {c.text}
        </span>
      )}
    </p>
  );
}

/** Carte KPI traçable : valeur + statut + panneau « D'où vient ce chiffre ? ». */
/**
 * `previous` : même période un an avant (N-1) ; `previous2` : deux ans avant (N-2, FIN-COMPARE-002) ;
 * `lowerIsBetter` pour une charge ou un ratio de coût (une baisse s'affiche en vert).
 */
export function FigureCard({
  figure,
  emphasis = false,
  previous,
  previous2,
  lowerIsBetter = false,
  previousLabel = "N-1",
  previous2Label = "N-2",
  share,
  shareBase = "CA",
  compact = false,
  incomplete = false,
  note,
}: {
  figure: Figure;
  /** Des factures d'achat manquent sans doute : une évolution favorable s'affiche en gris, jamais en vert (C19-232). */
  incomplete?: boolean;
  /** Évolution ou précision courte, lue sous le chiffre, dans la carte. */
  note?: React.ReactNode;
  share?: Figure | null;
  shareBase?: string;
  /** Téléphone : deux cartes par ligne (audit Finance F-20), chiffres plus petits sous 640 px. */
  compact?: boolean;
  emphasis?: boolean;
  previous?: Figure;
  previous2?: Figure;
  lowerIsBetter?: boolean;
  previousLabel?: string;
  previous2Label?: string;
}) {
  const negative = figure.value?.startsWith("-");
  const plain = plainFigure(figure.label);
  // Chiffre absent : la raison se lit d'abord, avant le détail du calcul (tour 22 de l'aide).
  const reason = figure.value === null ? pourquoiManque(figure) : null;
  return (
    <article
      className={cn(
        "relative flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border bg-surface p-5 shadow-xs",
        compact && "max-sm:p-3",
        // Deux cartes par ligne au téléphone : l'explication ouverte prend toute la largeur, sinon elle se lit sur 88 px (C11-153).
        "max-sm:has-[details[open]]:col-span-full",
        emphasis ? "border-accent/40 shadow-[0_18px_44px_-28px_var(--accent)]" : "border-border",
      )}
      data-figure={figure.key}
    >
      {emphasis && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,var(--accent),var(--aube),transparent)]"
        />
      )}
      {/* Tour 12 (v0.859) : sur iPhone SE, le badge DÉMO laissait 50 px au libellé (« Nombre de / tickets » sur 3 lignes) ;
          le badge passe dessous quand le libellé n'a pas 6rem. */}
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <h3 className="min-w-0 flex-[1_1_6rem] text-meta font-medium leading-snug text-muted">{figure.label}</h3>
        {figure.isDemo && (
          <Badge tone="demo" title="Donnée de démonstration fictive">
            DÉMO
          </Badge>
        )}
      </div>
      <p
        className={cn(
          "num mt-2 font-bold tracking-[-0.035em]",
          figure.value === null ? "text-lead leading-7 text-muted" : "text-h1 leading-none",
          compact && "max-sm:text-lg",
          figure.value === null ? "" : negative ? "text-danger" : "text-fg",
        )}
        data-value
        data-manque={reason ?? undefined}
      >
        {figure.value === null ? "Donnée manquante" : formatFigure(figure)}
        {share && share.value !== null && (
          <span
            className={cn(
              "ml-2 align-middle text-meta font-semibold tracking-normal text-muted",
              compact && "max-sm:ml-0 max-sm:mt-1 max-sm:block max-sm:text-xs",
            )}
            data-share
          >
            {share.value.replace(".", ",")} % du {shareBase}
          </span>
        )}
      </p>
      {note && <div className="mt-1.5 text-xs">{note}</div>}
      {(previous || previous2) && (
        <div className="mt-3 space-y-1.5">
          {previous && (
            <Compare
              label={previousLabel}
              figure={figure}
              previous={previous}
              lowerIsBetter={lowerIsBetter}
              compact={compact}
              incomplete={incomplete}
            />
          )}
          {previous2 && (
            <Compare
              label={previous2Label}
              figure={figure}
              previous={previous2}
              lowerIsBetter={lowerIsBetter}
              second
              compact={compact}
              incomplete={incomplete}
            />
          )}
        </div>
      )}
      {/* Visuel v0.445 (demande du porteur 14/12) : statut, fiabilité et avertissements dans « D'où vient ce chiffre ? », pas sur la carte. */}
      <div className="mt-auto pt-3">
        <details className="group @container border-t border-border pt-2.5 text-xs text-muted">
          <summary className="inline-flex select-none items-center gap-1 rounded font-medium text-accent hover:underline">
            <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden />
            {reason ? "Pourquoi ce chiffre manque ?" : "D'où vient ce chiffre ?"}
          </summary>
          {reason && <p className="mt-2 text-sm font-medium leading-snug text-fg">{reason}</p>}
          {/* La phrase simple d'abord, sur toute la largeur : c'est elle que cherche un débutant (tour 16 de l'aide). */}
          {plain && (
            <p className="mt-2 text-sm leading-snug text-fg" data-figure-plain>
              {plain}
            </p>
          )}
          {/* Carte étroite (deux par ligne au téléphone) : libellé au-dessus de sa valeur, sinon le texte était coupé. */}
          <dl
            className="mt-2 grid grid-cols-1 [overflow-wrap:anywhere] @min-[20rem]:grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-surface-2 p-3 text-xs leading-snug"
            style={{ hyphens: "auto", WebkitHyphens: "auto" }}
          >
            <dt className="font-semibold text-muted">Statut</dt>
            <dd>
              {DATA_STATUS_LABEL[figure.status]} · fiabilité {RELIABILITY_LABEL[figure.reliability]}
            </dd>
            {figure.warnings.length > 0 && (
              <>
                <dt className="font-semibold text-muted">À savoir</dt>
                <dd>
                  <ul className="list-disc pl-4">
                    {[...new Set(figure.warnings)].map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
            <dt className="font-semibold text-muted">Formule</dt>
            <dd>{figure.formula}</dd>
            <dt className="font-semibold text-muted">Sources</dt>
            <dd>{figure.sources.join(" ; ")}</dd>
            <dt className="font-semibold text-muted">Période</dt>
            <dd>
              {fmtDay(figure.period.from)} → {fmtDay(figure.period.to)}
            </dd>
            <dt className="font-semibold text-muted">Dernier import</dt>
            <dd>{fmtDate(figure.lastSyncAt)}</dd>
            <dt className="font-semibold text-muted">Calculé le</dt>
            <dd>{fmtDate(figure.computedAt)}</dd>
            <dt className="font-semibold text-muted">Validation</dt>
            <dd>
              {figure.validation === "validated"
                ? "Validé"
                : figure.validation === "not_validated"
                  ? "Non validé"
                  : "Sans objet"}
            </dd>
            <dt className="font-semibold text-muted">Justificatifs</dt>
            <dd>{figure.evidence.length ? `${pluriel(figure.evidence.length, "pièce")}` : "aucun"}</dd>
          </dl>
        </details>
      </div>
    </article>
  );
}

/** Valeur d'une Figure en ligne (tableaux) : « Donnée manquante » si absente, formule et avertissements au survol. */
export function FigureInline({
  figure,
  prefix = "",
  estimate = true,
}: {
  figure: Figure;
  prefix?: string;
  /** `false` pour un simple comptage (nombre d'avis…), qui n'est pas une estimation. */
  estimate?: boolean;
}) {
  const plain = plainFigure(figure.label);
  const title = [...(plain ? [plain] : []), figure.formula, ...figure.warnings].join(" · ");
  if (figure.value === null)
    return (
      // Tour 18 (v0.887) : interligne serré, sinon « Donnée manquante » sur 2 lignes prend l'interligne d'un grand chiffre.
      <span
        className="inline-block text-xs leading-tight text-muted"
        title={title}
        data-figure={figure.key}
        data-manque={pourquoiManque(figure)}
      >
        Donnée manquante
      </span>
    );
  return (
    <span className="num" title={title} data-figure={figure.key}>
      {prefix}
      {formatFigure(figure)}
      {estimate && <span className="ml-1 inline-block text-xs text-muted">estim.</span>}
    </span>
  );
}
