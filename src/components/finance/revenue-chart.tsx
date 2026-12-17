import { Money, formatEUR } from "@/lib/finance";

/** Histogramme SVG du CA HT journalier (rendu serveur, accessible) : barres arrondies en dégradé, repères horizontaux discrets. */
export function RevenueChart({ data }: { data: { date: string; amountHt: string }[] }) {
  if (!data.length) return null;
  const values = data.map((d) => Money.of(d.amountHt));
  const max = values.reduce((m, v) => (v.compare(m) > 0 ? v : m), Money.zero());
  const W = 720,
    H = 200,
    pad = 4,
    top = 14;
  const bw = (W - pad * 2) / data.length;
  const maxN = max.isZero() ? 1 : Number(max.toFixed()); // usage graphique uniquement (pas de calcul financier)
  const barW = Math.min(bw * 0.62, 28);
  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H + 22}`}
        className="h-auto w-full"
        role="img"
        aria-label="Chiffre d'affaires HT par jour"
      >
        <defs>
          <linearGradient id="rev-bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent-text)" />
            <stop offset="1" stopColor="var(--accent)" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1="0"
            x2={W}
            y1={H - f * (H - top)}
            y2={H - f * (H - top)}
            stroke="var(--border)"
            strokeDasharray="2 5"
          />
        ))}
        <line x1="0" x2={W} y1={H} y2={H} stroke="var(--border-strong)" />
        {data.map((d, i) => {
          const v = Number(values[i]!.toFixed());
          const h = Math.max(v > 0 ? 3 : 0, (v / maxN) * (H - top));
          const x = pad + i * bw + (bw - barW) / 2;
          const isMax = v > 0 && v === maxN;
          return (
            <g key={d.date}>
              <rect
                className="bar-grow"
                style={{ animationDelay: `${Math.min(i * 18, 500)}ms` }}
                x={x}
                y={H - h}
                width={barW}
                height={h}
                rx={Math.min(5, barW / 2)}
                fill={v > 0 ? (isMax ? "var(--aube)" : "url(#rev-bar)") : "transparent"}
              >
                <title>{`${d.date.split("-").reverse().join("/")} : ${formatEUR(values[i]!)} HT`}</title>
              </rect>
              {(i === 0 || i === data.length - 1 || data.length <= 14 || i % 7 === 0) && (
                <text x={pad + i * bw + bw / 2} y={H + 16} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
                  {d.date.slice(8)}/{d.date.slice(5, 7)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex items-center gap-2 text-xs text-muted">
        <span aria-hidden className="h-2 w-2 rounded-full bg-aube" />
        Maximum journalier : <span className="num font-semibold text-fg">{formatEUR(max)} HT</span>
      </figcaption>
    </figure>
  );
}
