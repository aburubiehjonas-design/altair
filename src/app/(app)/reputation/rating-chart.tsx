import type { Figure } from "@/lib/finance";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MONTHS_LONG = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthLabel = (m: string, long = false) =>
  `${(long ? MONTHS_LONG : MONTHS)[Number(m.slice(5, 7)) - 1]} ${long ? m.slice(0, 4) : m.slice(2, 4)}`;
const fr = (v: string) => v.replace(".", ",");

type Point = { month: string; count: number; figure: Figure };
const title = (p: Point) =>
  p.figure.value === null
    ? `${monthLabel(p.month, true)} : Donnée manquante`
    : `${monthLabel(p.month, true)} : ${fr(p.figure.value)} / 5 (${p.count.toLocaleString("fr-FR")} avis)`;

/** Le dessin, large (ordinateur) ou étroit (téléphone : douze mois d'un coup d'œil, initiale du mois). */
function Dessin({ points, etroit = false }: { points: Point[]; etroit?: boolean }) {
  const W = etroit ? 340 : 720,
    H = etroit ? 170 : 200,
    top = 12,
    left = etroit ? 20 : 28;
  const y = (v: number) => top + (H - top * 2) * (1 - (v - 1) / 4);
  const x = (i: number) => (points.length === 1 ? (W + left) / 2 : left + (i * (W - left - 12)) / (points.length - 1));
  // Segments continus entre mois renseignés (un mois manquant coupe la courbe).
  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.figure.value === null) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(Number(p.figure.value)).toFixed(1)} `;
  });
  if (cur) segs.push(cur);
  return (
    <svg
      viewBox={`0 0 ${W} ${H + 36}`}
      className={`h-auto w-full overflow-visible ${etroit ? "sm:hidden" : "pr-4 max-sm:hidden"}`}
      role="img"
      aria-label="Note moyenne mois par mois, sur 5"
    >
      {[1, 2, 3, 4, 5].map((v) => (
        <g key={v}>
          <line
            x1={left}
            x2={W}
            y1={y(v)}
            y2={y(v)}
            stroke="var(--border)"
            strokeDasharray={v === 1 || v === 5 ? undefined : "3 4"}
          />
          <text x={left - 8} y={y(v) + 3} textAnchor="end" fontSize="12" fill="var(--text-muted)">
            {v}
          </text>
        </g>
      ))}
      {segs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
      ))}
      {points.map((p, i) =>
        p.figure.value === null ? (
          <text key={p.month} x={x(i)} y={H + 31} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
            <title>{title(p)}</title>—
          </text>
        ) : (
          <circle
            key={p.month}
            cx={x(i)}
            cy={y(Number(p.figure.value))}
            r={4}
            fill="var(--accent)"
            data-month={p.month}
          >
            <title>{title(p)}</title>
          </circle>
        ),
      )}
      {points.map((p, i) => (
        <text key={`l${p.month}`} x={x(i)} y={H + 14} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {etroit ? MONTHS[Number(p.month.slice(5, 7)) - 1]!.charAt(0).toUpperCase() : monthLabel(p.month)}
        </text>
      ))}
    </svg>
  );
}

/**
 * Courbe de la note moyenne mois par mois (SVG rendu serveur, axe fixe de 1 à 5). Un mois sans avis coupe le tracé et porte
 * « — » sous le nom du mois (hors de l'axe des notes) : jamais 0. Les nombres ne servent qu'au dessin ; un tableau accessible
 * reprend les valeurs. Au téléphone, les douze mois tiennent dans l'écran : avant, il s'ouvrait sur les plus anciens (C04-208).
 */
export function RatingChart({ points }: { points: Point[] }) {
  if (!points.length) return null;
  return (
    <figure>
      <Dessin points={points} />
      <Dessin points={points} etroit />
      <figcaption className="sr-only">
        <table>
          <caption>Note moyenne par mois</caption>
          <thead>
            <tr>
              <th scope="col">Mois</th>
              <th scope="col">Note moyenne</th>
              <th scope="col">Nombre d&apos;avis</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month}>
                <td>{monthLabel(p.month, true)}</td>
                <td>{p.figure.value === null ? "Donnée manquante" : `${fr(p.figure.value)} / 5`}</td>
                <td>{p.count.toLocaleString("fr-FR")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}
