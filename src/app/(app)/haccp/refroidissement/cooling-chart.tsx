import type { CurvePoint } from "@/lib/haccp/cooling";
import { fmtTime } from "@/lib/format/date-heure";
import { degText } from "@/lib/haccp/cooling-text";

/**
 * Courbe de refroidissement mesurée (v0.325) : chaque point est une mesure réelle (heure serveur), reliés par une ligne.
 * Bande de la zone de danger (cible → 63 °C), ligne du délai (2 h par défaut). Aucun point inventé entre deux mesures.
 * Les nombres servent seulement au dessin (pixels), jamais à un calcul de conformité : celui-ci est fait par le serveur.
 */
interface ChartProps {
  curve: CurvePoint[];
  targetTemp: string;
  maxMinutes: number;
  nowMinutes?: number | null;
  compact?: boolean;
  label: string;
}

/**
 * C01-236 : au téléphone, la grande courbe a son propre dessin. Réduite de moitié, celle de l'ordinateur s'écrivait en 6 px.
 */
export function CoolingChart(p: ChartProps) {
  if (!p.curve.length) return null;
  // C01-346 : le dessin grandit avec sa carte ; sans borne, ses textes doublaient de taille sur tablette.
  if (p.compact) return <Dessin {...p} W={320} H={120} className="max-w-md" />;
  return (
    <>
      <Dessin {...p} W={340} H={230} className="sm:hidden" />
      <Dessin {...p} W={640} H={260} className="max-w-3xl max-sm:hidden" />
    </>
  );
}

/** Au plus 6 repères d'heure : un suivi laissé ouvert deux jours en écrivait une centaine les uns sur les autres. */
export function graduations(xMax: number): number[] {
  let step = 30;
  while (xMax / step > 6) step *= 2;
  return Array.from({ length: Math.floor(xMax / step) + 1 }, (_, i) => i * step);
}

function Dessin({
  curve,
  targetTemp,
  maxMinutes,
  nowMinutes,
  compact = false,
  label,
  W,
  H,
  className,
}: ChartProps & { W: number; H: number; className?: string }) {
  const t0 = curve[0]!.at.getTime();
  const pts = curve.map((p) => ({ ...p, m: (p.at.getTime() - t0) / 60_000, v: Number(p.temp) }));
  const target = Number(targetTemp);
  const pad = compact ? { l: 30, r: 10, t: 8, b: 18 } : { l: 40, r: 16, t: 14, b: 30 };
  const xMax = Math.max(maxMinutes + 10, ...pts.map((p) => p.m + 5), (nowMinutes ?? 0) + 5);
  const yMax = Math.max(75, ...pts.map((p) => p.v + 5));
  const yMin = Math.min(0, ...pts.map((p) => p.v - 2));
  const x = (m: number) => pad.l + (m / xMax) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + ((yMax - v) / (yMax - yMin)) * (H - pad.t - pad.b);
  const exit = pts.find((p) => p.kind !== "debut" && p.v < target);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p.m).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const xTicks = graduations(xMax);
  const yTicks = [0, target, 63].filter((v, i, a) => a.indexOf(v) === i);
  // Délai collé au bord gauche (suivi resté ouvert longtemps) : son nom passe à droite du trait au lieu d'être coupé,
  // et en bas : en haut, il couvrait la température de départ (tour 118).
  const delaiSerre = x(maxMinutes) - pad.l < 40;
  const last = pts[pts.length - 1]!;
  const tl = (m: number) => (m % 60 === 0 ? `${m / 60} h` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60}`);
  return (
    <figure className={`m-0 min-w-0 ${className ?? ""}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full" data-cooling-chart>
        {/* Zone de danger : de la T° cible à 63 °C */}
        <rect
          x={pad.l}
          y={y(63)}
          width={W - pad.l - pad.r}
          height={y(target) - y(63)}
          fill="var(--warning)"
          opacity={0.08}
        />
        {!compact && (
          <text
            x={x(maxMinutes) - pad.l > 170 ? x(maxMinutes) - 6 : W - pad.r - 4}
            y={y(63) + 14}
            textAnchor="end"
            fontSize={12}
            fill="var(--text-muted)"
          >
            zone de danger ({degText(targetTemp)} à 63&nbsp;°C)
          </text>
        )}
        {yTicks.map((v) => (
          <g key={v}>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--border)"
              strokeDasharray={v === target ? "4 3" : undefined}
            />
            <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" fontSize={compact ? 10 : 12} fill="var(--text-muted)">
              {String(v).replace(".", ",")}°
            </text>
          </g>
        ))}
        {/* Délai maximal */}
        <line
          x1={x(maxMinutes)}
          x2={x(maxMinutes)}
          y1={pad.t}
          y2={H - pad.b}
          stroke="var(--danger)"
          strokeDasharray="4 3"
          opacity={0.6}
        />
        <text
          x={delaiSerre ? x(maxMinutes) + 5 : x(maxMinutes) - 4}
          y={delaiSerre ? H - pad.b - 5 : pad.t + 9}
          textAnchor={delaiSerre ? "start" : "end"}
          fontSize={compact ? 10 : 12}
          fill="var(--danger)"
        >
          {tl(maxMinutes)}
        </text>
        {!compact &&
          xTicks.map((m) => (
            <text key={m} x={x(m)} y={H - pad.b + 14} textAnchor="middle" fontSize={12} fill="var(--text-muted)">
              {tl(m)}
            </text>
          ))}
        {nowMinutes !== undefined && nowMinutes !== null && (
          <line
            x1={x(nowMinutes)}
            x2={x(nowMinutes)}
            y1={pad.t}
            y2={H - pad.b}
            stroke="var(--text-muted)"
            strokeWidth={1}
            opacity={0.5}
          />
        )}
        <path
          d={path}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {pts.map((p, i) => (
          <g key={i}>
            <circle
              cx={x(p.m)}
              cy={y(p.v)}
              r={compact ? 3.5 : 4.5}
              fill={p === exit ? "var(--success)" : "var(--accent)"}
              stroke="var(--surface)"
              strokeWidth={2}
            >
              <title>{`${fmtTime(p.at)} · ${p.temp.replace(".", ",")} °C${p.kind === "debut" ? " (départ)" : p.kind === "fin" ? " (fin)" : ""}${p.note ? ` · ${p.note}` : ""}${p.by ? ` · ${p.by}` : ""}`}</title>
            </circle>
            {/* Hit target plus grand que le point */}
            <circle cx={x(p.m)} cy={y(p.v)} r={12} fill="transparent">
              <title>{`${fmtTime(p.at)} · ${p.temp.replace(".", ",")} °C`}</title>
            </circle>
          </g>
        ))}
        {!compact && exit && (
          <text
            x={x(exit.m) > W * 0.6 ? x(exit.m) - 7 : x(exit.m) + 7}
            textAnchor={x(exit.m) > W * 0.6 ? "end" : "start"}
            y={y(exit.v) - 9}
            fontSize={12}
            fontWeight={600}
            fill="var(--text)"
          >
            sous {degText(targetTemp)} °C à {fmtTime(exit.at)}
          </text>
        )}
        {!compact && !exit && (
          <text
            x={x(last.m) > W * 0.6 ? x(last.m) - 7 : x(last.m) + 7}
            textAnchor={x(last.m) > W * 0.6 ? "end" : "start"}
            y={y(last.v) - 9}
            fontSize={12}
            fill="var(--text)"
          >
            {last.temp.replace(".", ",")} °C à {fmtTime(last.at)}
          </text>
        )}
      </svg>
    </figure>
  );
}
