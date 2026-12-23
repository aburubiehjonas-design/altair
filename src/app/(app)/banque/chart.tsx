import { Money, formatEUR } from "@/lib/finance";

/** Graduations rondes (1, 2 ou 5 × 10ⁿ) couvrant l'étendue : pour le dessin seulement. */
export function roundTicks(min: number, max: number, count = 4): number[] {
  const raw = (max - min || Math.abs(max) || 1) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const from = Math.floor(min / step),
    to = Math.max(from + 1, Math.ceil(max / step));
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}
const axisLabel = (v: number) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(v)} €`;

/**
 * Courbe du solde prévu jour par jour (SVG rendu serveur), avec les montants à gauche, le zéro et le seuil d'alerte.
 * Le tracé s'étire à la largeur ; les textes sont en HTML, donc à la même taille du téléphone au grand écran (C19-007).
 */
export function TreasuryChart({
  series,
  threshold,
}: {
  series: { date: string; balance: string }[];
  threshold: string;
}) {
  if (!series.length) return null;
  // Valeurs converties en nombres uniquement pour le dessin (aucun calcul financier).
  const vals = series.map((s) => Number(Money.of(s.balance).toFixed()));
  const thr = Number(Money.of(threshold).toFixed());
  const ticks = roundTicks(Math.min(...vals, thr, 0), Math.max(...vals, thr, 0));
  const min = ticks[0]!,
    max = ticks.at(-1)!;
  const pct = (v: number) => (1 - (v - min) / (max - min)) * 100;
  const x = (i: number) => (series.length === 1 ? 50 : (i * 100) / (series.length - 1));
  const path = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${pct(v).toFixed(2)}`).join(" ");
  const every = Math.max(1, Math.ceil((series.length - 1) / 4));
  const days = series
    .map((s, i) => ({ s, i }))
    .filter(({ i }) => i === series.length - 1 || (i % every === 0 && series.length - 1 - i >= every * 0.75));
  const under = vals.some((v) => v < thr);
  return (
    <figure data-treasury-chart>
      <div className="flex gap-2">
        <div className="relative h-48 w-16 shrink-0 text-right text-xs text-muted sm:h-60 sm:w-20" aria-hidden>
          {ticks.map((t) => (
            <span
              key={t}
              className="num absolute right-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${pct(t)}%` }}
            >
              {axisLabel(t)}
            </span>
          ))}
        </div>
        <div className="relative h-48 min-w-0 flex-1 sm:h-60">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            role="img"
            aria-label="Solde prévu jour par jour"
          >
            <defs>
              <clipPath id="sous-seuil">
                <rect x="0" y={pct(thr)} width="100" height={Math.max(0, 100 - pct(thr))} />
              </clipPath>
            </defs>
            {ticks.map((t) => (
              <line
                key={t}
                x1={0}
                x2={100}
                y1={pct(t)}
                y2={pct(t)}
                stroke={t === 0 ? "var(--border-strong)" : "var(--border)"}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {thr !== 0 && (
              <line
                x1={0}
                x2={100}
                y1={pct(thr)}
                y2={pct(thr)}
                stroke="var(--warning)"
                strokeDasharray="6 5"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={`${path} L${x(series.length - 1)},${pct(min)} L${x(0)},${pct(min)} Z`}
              fill="var(--accent)"
              opacity={0.08}
            />
            <path
              d={path}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {under && (
              <path
                d={path}
                clipPath="url(#sous-seuil)"
                fill="none"
                stroke="var(--danger)"
                strokeWidth={2.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        </div>
      </div>
      <div className="relative ml-[4.5rem] mt-2 h-4 text-xs text-muted sm:ml-[5.5rem]" aria-hidden>
        {days.map(({ s, i }) => (
          <span
            key={s.date}
            className={`num absolute whitespace-nowrap ${i === 0 ? "" : i === series.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}
            style={{ left: `${x(i)}%` }}
          >
            {s.date.slice(8)}/{s.date.slice(5, 7)}
          </span>
        ))}
      </div>
      {(thr !== 0 || under) && (
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {thr !== 0 && (
            <span>
              <span className="mr-1.5 inline-block w-5 border-t-2 border-dashed border-warning align-middle" />
              Seuil d&apos;alerte : {formatEUR(Money.of(threshold))}
            </span>
          )}
          {under && (
            <span>
              <span className="mr-1.5 inline-block w-5 border-t-2 border-danger align-middle" />
              {thr === 0 ? "Compte à découvert" : "Sous le seuil"}
            </span>
          )}
        </p>
      )}
      <figcaption className="sr-only">
        Solde prévu de {formatEUR(Money.of(series[0]!.balance))} à {formatEUR(Money.of(series.at(-1)!.balance))}.
      </figcaption>
    </figure>
  );
}
