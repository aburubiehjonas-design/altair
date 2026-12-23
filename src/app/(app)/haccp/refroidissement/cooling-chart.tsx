import type { CurvePoint } from "@/lib/haccp/cooling";
import { fmtTime } from "@/lib/format/date-heure";
import { degText } from "@/lib/haccp/cooling-text";

/**
 * Courbe de refroidissement mesurée (v0.325) : chaque point est une mesure réelle (heure serveur), reliés par une ligne.
 * Bande de la zone de danger (cible → 63 °C), ligne du délai (2 h par défaut). Aucun point inventé entre deux mesures.
 * Les nombres servent seulement au dessin (pixels), jamais à un calcul de conformité : celui-ci est fait par le serveur.
 */
export function CoolingChart({
  curve,
  targetTemp,
  maxMinutes,
  nowMinutes,
  compact = false,
  label,
}: {
  curve: CurvePoint[];
  targetTemp: string;
  maxMinutes: number;
  nowMinutes?: number | null;
  compact?: boolean;
  label: string;
}) {
  if (!curve.length) return null;
  const t0 = curve[0]!.at.getTime();
  const pts = curve.map((p) => ({ ...p, m: (p.at.getTime() - t0) / 60_000, v: Number(p.temp) }));
  const target = Number(targetTemp);
  const W = compact ? 320 : 640,
    H = compact ? 120 : 260;
  const pad = compact ? { l: 30, r: 10, t: 8, b: 18 } : { l: 40, r: 16, t: 14, b: 30 };
  const xMax = Math.max(maxMinutes + 10, ...pts.map((p) => p.m + 5), (nowMinutes ?? 0) + 5);
  const yMax = Math.max(75, ...pts.map((p) => p.v + 5));
  const yMin = Math.min(0, ...pts.map((p) => p.v - 2));
  const x = (m: number) => pad.l + (m / xMax) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + ((yMax - v) / (yMax - yMin)) * (H - pad.t - pad.b);
  const exit = pts.find((p) => p.kind !== "debut" && p.v < target);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p.m).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const xTicks = Array.from({ length: Math.floor(xMax / 30) + 1 }, (_, i) => i * 30).filter((m) => m <= xMax);
  const yTicks = [0, target, 63].filter((v, i, a) => a.indexOf(v) === i);
  const last = pts[pts.length - 1]!;
  const tl = (m: number) => (m % 60 === 0 ? `${m / 60} h` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60}`);
  return (
    <figure className="m-0 min-w-0">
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
          <text x={W - pad.r - 4} y={y(63) + 12} textAnchor="end" fontSize={12} fill="var(--text-muted)">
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
            <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" fontSize={compact ? 9 : 10} fill="var(--text-muted)">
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
        <text x={x(maxMinutes) - 3} y={pad.t + 9} textAnchor="end" fontSize={compact ? 9 : 10} fill="var(--danger)">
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
