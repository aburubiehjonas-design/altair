import { Money, formatEUR } from "@/lib/finance";

/** Courbe du solde prévu jour par jour (SVG rendu serveur) avec la ligne du seuil d'alerte et le zéro. */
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
  const max = Math.max(...vals, thr, 0),
    min = Math.min(...vals, thr, 0);
  const W = 720,
    H = 200,
    top = 10,
    span = max - min || 1;
  const y = (v: number) => top + (H - top * 2) * (1 - (v - min) / span);
  const x = (i: number) => (series.length === 1 ? W / 2 : (i * W) / (series.length - 1));
  const path = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const ticks = series
    .map((s, i) => ({ s, i }))
    .filter(
      ({ i }) =>
        i === 0 || i === series.length - 1 || (series.length > 14 ? i % Math.ceil(series.length / 6) === 0 : true),
    );
  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H + 18}`}
        className="h-auto w-full overflow-visible max-sm:[&_text]:text-xl"
        role="img"
        aria-label="Solde prévu jour par jour"
      >
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--border-strong)" />
        {thr !== 0 && (
          <line x1={0} x2={W} y1={y(thr)} y2={y(thr)} stroke="var(--warning)" strokeDasharray="6 5">
            <title>{`Seuil d'alerte : ${formatEUR(Money.of(threshold))}`}</title>
          </line>
        )}
        <path d={`${path} L${x(series.length - 1)},${y(min)} L0,${y(min)} Z`} fill="var(--accent)" opacity={0.08} />
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
        {vals.map(
          (v, i) =>
            v < thr && (
              <circle key={i} cx={x(i)} cy={y(v)} r={3} fill="var(--danger)">
                <title>{`${series[i]!.date.split("-").reverse().join("/")} : ${formatEUR(Money.of(series[i]!.balance))}`}</title>
              </circle>
            ),
        )}
        {ticks.map(({ s, i }) => (
          <text
            key={s.date}
            x={Math.min(W - 16, Math.max(16, x(i)))}
            y={H + 14}
            textAnchor="middle"
            fontSize="12"
            fill="var(--text-muted)"
          >
            {s.date.slice(8)}/{s.date.slice(5, 7)}
          </text>
        ))}
      </svg>
      <figcaption className="sr-only">
        Solde prévu de {formatEUR(Money.of(series[0]!.balance))} à {formatEUR(Money.of(series.at(-1)!.balance))}.
      </figcaption>
    </figure>
  );
}
