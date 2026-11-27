import { Money, formatEUR } from "@/lib/finance";

/** Histogramme SVG du CA HT journalier (rendu serveur, accessible). */
export function RevenueChart({ data }: { data: { date: string; amountHt: string }[] }) {
  if (!data.length) return null;
  const values = data.map((d) => Money.of(d.amountHt));
  const max = values.reduce((m, v) => (v.compare(m) > 0 ? v : m), Money.zero());
  const W = 720, H = 180, pad = 4;
  const bw = (W - pad * 2) / data.length;
  const maxN = max.isZero() ? 1 : Number(max.toFixed()); // usage graphique uniquement (pas de calcul financier)
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="h-auto w-full" role="img" aria-label="Chiffre d'affaires HT par jour">
        <line x1="0" x2={W} y1={H} y2={H} stroke="var(--border)" />
        {data.map((d, i) => {
          const v = Number(values[i]!.toFixed());
          const h = Math.max(v > 0 ? 2 : 0, (v / maxN) * (H - 10));
          const x = pad + i * bw;
          return (
            <g key={d.date}>
              <rect x={x + bw * 0.15} y={H - h} width={bw * 0.7} height={h} rx={Math.min(3, bw * 0.2)} fill={v > 0 ? "var(--accent)" : "transparent"} opacity={0.85}>
                <title>{`${d.date.split("-").reverse().join("/")} : ${formatEUR(values[i]!)} HT`}</title>
              </rect>
              {(i === 0 || i === data.length - 1 || data.length <= 14 || i % 7 === 0) && (
                <text x={x + bw / 2} y={H + 14} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{d.date.slice(8)}/{d.date.slice(5, 7)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="sr-only">Maximum journalier : {formatEUR(max)} HT</figcaption>
    </figure>
  );
}
