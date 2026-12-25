import { D, formatUnitPrice } from "@/lib/finance";

const day = (d: string) => d.split("-").reverse().join("/");
const W = 600,
  H = 160,
  P = 10;

/** Courbe des prix payés, avec ses repères : prix le plus haut, le plus bas, première et dernière date. */
export function PriceCurve({ points, unit }: { points: { unitPriceHt: string; date: string }[]; unit: string }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => new D(p.unitPriceHt));
  const min = D.min(...vals),
    max = D.max(...vals);
  const flat = max.eq(min);
  // Positions calculées en décimal, arrondies au pixel pour le dessin seulement. Prix stable : ligne au milieu.
  const xy = vals.map(
    (v, i) =>
      [
        P + Math.round((i * (W - 2 * P)) / (vals.length - 1)),
        flat
          ? H / 2
          : H -
            P -
            v
              .minus(min)
              .div(max.minus(min))
              .times(H - 2 * P)
              .round()
              .toNumber(),
      ] as const,
  );
  const line = xy.map(([x, y]) => `${x},${y}`).join(" ");
  return (
    <figure data-price-curve>
      <div className="flex gap-3">
        <div className="num flex shrink-0 flex-col justify-between py-1 text-right text-xs text-muted" aria-hidden>
          {flat ? (
            <span className="my-auto">{formatUnitPrice(max)}</span>
          ) : (
            <>
              <span>{formatUnitPrice(max)}</span>
              <span>{formatUnitPrice(min)}</span>
            </>
          )}
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-36 w-full min-w-0 border-b border-l border-border sm:h-44"
          role="img"
          aria-label={`Évolution du prix par ${unit} : de ${formatUnitPrice(vals[0]!)} à ${formatUnitPrice(vals.at(-1)!)}, au plus haut ${formatUnitPrice(max)}, au plus bas ${formatUnitPrice(min)}`}
        >
          <polygon fill="var(--accent)" opacity="0.08" points={`${xy[0]![0]},${H} ${line} ${xy.at(-1)![0]},${H}`} />
          <polyline
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            points={line}
          />
          {/* Points dessinés par le bout rond d'un trait nul : ils restent ronds quand la courbe s'étire. */}
          {xy.map(([x, y], i) => (
            <path
              key={i}
              d={`M${x} ${y}h0`}
              stroke="var(--accent)"
              strokeWidth="7"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
      <figcaption className="num mt-1.5 flex justify-between text-xs text-muted">
        <span>{day(points[0]!.date)}</span>
        <span>Prix HT / {unit}</span>
        <span>{day(points.at(-1)!.date)}</span>
      </figcaption>
    </figure>
  );
}
