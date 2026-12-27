import { insecable } from "@/lib/format/espaces";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Minus, PlugZap } from "lucide-react";
import { DATA_STATUS_LABEL, type Reliability } from "@/lib/finance";
import { formatFigure } from "@/components/finance/figure";
import { cn } from "@/components/ui/cn";
import {
  comparedDays,
  MISSING,
  salesStoppedSince,
  tileValue,
  TILE_MEANING,
  type BriefLine,
  type HomeTile,
} from "@/lib/home/figures";
import { frDate } from "@/lib/home/dates";
import type { HomeFigures } from "@/lib/services/steering/home-figures";

const TONE = { good: "text-success", bad: "text-danger", neutral: "text-muted" } as const;
const ARROW = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus } as const;
const RELIABILITY: Record<Reliability, string> = { high: "élevée", medium: "moyenne", low: "faible", none: "aucune" };

function Tile({ t }: { t: HomeTile }) {
  const missing = t.figure.value === null;
  const Arrow = t.change ? ARROW[t.change.direction] : null;
  return (
    <Link
      href={t.href}
      data-home-tile={t.key}
      data-status={t.figure.status}
      className="flex h-full min-h-24 flex-col rounded-xl border border-border bg-surface px-3 py-2.5 touch-manipulation hover:border-accent"
    >
      <span className="text-meta leading-snug text-muted first-letter:uppercase">{t.label}</span>
      <span
        className={cn(
          "num mt-0.5 font-semibold leading-tight tracking-[-0.01em]",
          missing ? "text-body text-muted" : "whitespace-nowrap text-xl sm:text-2xl",
          !missing && t.figure.value!.startsWith("-") ? "text-danger" : !missing && "text-fg",
        )}
      >
        {tileValue(t.figure)}
      </span>
      {/* Le point est posé dans la marge : quand la remarque passe à la ligne, il est coupé au lieu de traîner au bout. */}
      <span className="mt-auto overflow-hidden pt-1 text-meta leading-snug text-muted">
        <span className="-ml-3.5 flex flex-wrap items-center *:ml-3.5">
          {t.change && Arrow && (
            <span className={cn("num inline-flex items-center gap-0.5 font-semibold", TONE[t.change.tone])}>
              <Arrow className="h-3.5 w-3.5" aria-hidden />
              {t.change.text}
              <span className="sr-only"> sur un an</span>
            </span>
          )}
          {t.second && t.second.value !== null && (
            <span className="num">
              {insecable(tileValue(t.second))}
              {t.second.unit === "percent" && " des ventes"}
            </span>
          )}
          {/* Le point sépare la part des ventes de la remarque : « 41,1 % des ventes · ventes incomplètes ». */}
          {t.note && (
            <span
              className={cn(
                t.second && t.second.value !== null && "relative before:absolute before:-left-2.5 before:content-['·']",
                t.alert && "font-semibold text-danger",
              )}
            >
              {insecable(t.note)}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}

/** « Chiffres clés » : huit chiffres au plus, chacun mène à la page qui l'explique ; le détail des calculs est en dessous. */
export function KeyFigures({
  f,
  tiles,
  connectHref,
}: {
  f: HomeFigures;
  tiles: readonly HomeTile[];
  connectHref: string | null;
}) {
  const until = `du ${frDate(f.period.from, "court")} au ${frDate(f.period.to, "court")}`;
  return (
    <section aria-labelledby="accueil-chiffres" className="mb-6" data-home-figures>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="accueil-chiffres" className="text-lead font-semibold text-fg">
          Chiffres clés
        </h2>
        {!f.noSales && (
          <p className="text-meta text-muted">
            Hors taxes, {until}, {comparedDays(f)}
          </p>
        )}
      </div>
      {f.noSales ? (
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface px-4 py-3"
          data-home-no-sales
        >
          <PlugZap className="h-5 w-5 shrink-0 text-accent" aria-hidden />
          <p className="min-w-0 flex-1 basis-56 text-sm text-fg">
            {f.lastSale
              ? `${f.shut ? "Restaurant fermé" : salesStoppedSince(f.lastSale)}. Vos chiffres reviendront ici ${f.shut ? "à la reprise" : "dès la prochaine"}.`
              : "Vos chiffres s'afficheront ici dès que les ventes de la caisse arriveront dans ALTAIR."}
          </p>
          {connectHref && !(f.shut && f.lastSale) && (
            <Link href={connectHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">
              {f.lastSale ? "Vérifier la caisse" : "Relier la caisse"}
            </Link>
          )}
        </div>
      ) : (
        <>
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(max(8rem,40%),1fr))] gap-2.5 lg:grid-cols-[repeat(auto-fit,minmax(max(11rem,22%),1fr))]">
            {tiles.map((t) => (
              <li key={t.key}>
                <Tile t={t} />
              </li>
            ))}
          </ul>
          <details className="group mt-2" data-home-sources>
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-meta font-medium text-muted hover:text-fg sm:min-h-8">
              Estimation de gestion. D&apos;où viennent ces chiffres ?
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mb-2 mt-1 max-w-3xl text-meta text-muted">
              Ces chiffres aident à piloter. Ils ne remplacent pas la comptabilité tenue dans Pennylane.
            </p>
            <dl className="grid gap-2.5 lg:grid-cols-2">
              {tiles.map((t) => (
                <div key={t.key} className="rounded-xl border border-border bg-surface px-3 py-2.5 text-meta">
                  <dt className="font-semibold text-fg first-letter:uppercase">
                    {t.label} :{" "}
                    <span className="num">{t.figure.value === null ? MISSING : formatFigure(t.figure)}</span>
                  </dt>
                  <dd className="mt-0.5 text-muted">
                    <p className="text-fg">{TILE_MEANING[t.key]}</p>
                    <details className="group/calc" data-home-calc>
                      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-accent touch-manipulation sm:min-h-8">
                        Voir le calcul exact
                        <span className="sr-only"> : {t.label}</span>
                        <ChevronDown
                          className="h-3.5 w-3.5 transition-transform group-open/calc:rotate-180"
                          aria-hidden
                        />
                      </summary>
                      <p>{t.figure.formula}</p>
                      <p>
                        Source : {t.figure.sources.join(", ")}. {DATA_STATUS_LABEL[t.figure.status]}, fiabilité{" "}
                        {RELIABILITY[t.figure.reliability]}.
                      </p>
                      {t.figure.warnings.slice(0, 2).map((w) => (
                        <p key={w}>{w}</p>
                      ))}
                    </details>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
    </section>
  );
}

const DOT = { danger: "bg-danger", warning: "bg-wait", good: "bg-ok", neutral: "bg-navy-dot" } as const;

/** « En bref » : trois phrases au plus, écrites par des règles fixes (src/lib/home/figures.ts). */
export function BriefCard({ lines }: { lines: readonly BriefLine[] }) {
  if (!lines.length) return null;
  return (
    <section
      aria-labelledby="accueil-bref"
      className="mb-6 rounded-xl border border-border bg-surface px-3 py-2 sm:px-4"
      data-home-brief
    >
      <h2 id="accueil-bref" className="sr-only">
        En bref
      </h2>
      <ul>
        {lines.map((l) => (
          <li key={l.key} data-brief={l.key}>
            <Link
              href={l.href}
              className="flex min-h-11 items-center gap-2.5 rounded-btn py-1 text-sm font-medium leading-snug text-fg touch-manipulation hover:text-accent sm:min-h-9"
            >
              <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", DOT[l.tone])} />
              {insecable(l.text)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Place gardée pendant le calcul : mêmes hauteurs que les vrais blocs, rien ne saute à l'arrivée des chiffres.
 * `brief` : lignes de « En bref » attendues (0 si le bloc est masqué). Le titre des chiffres passe sur deux lignes au
 * téléphone et la ligne « D'où viennent ces chiffres ? » suit les cases : les deux sont comptés.
 */
export function FiguresSkeleton({ count, brief }: { count: number; brief: number }) {
  return (
    <div aria-hidden className="animate-pulse" data-home-figures-loading>
      {brief > 0 && (
        <div className="mb-6 rounded-xl border border-border px-3 py-2 sm:px-4">
          {Array.from({ length: brief }, (_, i) => (
            <div key={i} className="flex h-11 items-center pointer-fine:sm:h-9">
              <div className="h-4 w-3/5 rounded bg-surface-2" />
            </div>
          ))}
        </div>
      )}
      {count > 0 && <TilesSkeleton count={count} />}
    </div>
  );
}

function TilesSkeleton({ count }: { count: number }) {
  return (
    <div className="mb-6">
      <div className="mb-2 h-11 sm:h-6.5">
        <div className="h-6 w-32 rounded bg-surface-2" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(max(8rem,40%),1fr))] gap-2.5 lg:grid-cols-[repeat(auto-fit,minmax(max(11rem,22%),1fr))]">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="h-24 rounded-xl bg-surface-2 lg:max-xl:h-28" />
        ))}
      </div>
      <div className="mt-2 h-11 pointer-fine:sm:h-8" />
    </div>
  );
}
