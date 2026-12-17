"use client";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from "react";
import { layerOf, type FloorItemDraft, type FloorKind } from "@/lib/floor/rules";

export type CanvasItem = FloorItemDraft & { key: string };
type Handle = "move" | "resize" | "rotate";

/** Chaises autour d'une table (positions locales, centre de la table = 0,0). */
function chairs(i: CanvasItem): { x: number; y: number }[] {
  const n = Math.min(i.seats ?? 0, 40);
  if (!n) return [];
  if (i.shape === "round") {
    const r = i.w / 2 + 13;
    return Array.from({ length: n }, (_, k) => {
      const a = (2 * Math.PI * k) / n - Math.PI / 2;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    });
  }
  const hw = i.w / 2 + 13,
    hh = i.h / 2 + 13;
  const along = (count: number, len: number) =>
    Array.from({ length: count }, (_, k) => -len / 2 + (len * (k + 0.5)) / count);
  if (i.shape === "square") {
    const per = [0, 0, 0, 0];
    for (let k = 0; k < n; k++) per[k % 4]!++;
    return [
      ...along(per[0]!, i.w).map((x) => ({ x, y: -hh })),
      ...along(per[1]!, i.w).map((x) => ({ x, y: hh })),
      ...along(per[2]!, i.h).map((y) => ({ x: -hw, y })),
      ...along(per[3]!, i.h).map((y) => ({ x: hw, y })),
    ];
  }
  const horizontal = i.w >= i.h;
  const ends = n >= 6 && n % 2 === 0 ? 2 : n >= 5 && n % 2 === 1 ? 1 : 0;
  const sides = n - ends,
    a = Math.ceil(sides / 2),
    b = sides - a;
  const len = horizontal ? i.w : i.h;
  const out = horizontal
    ? [...along(a, len).map((x) => ({ x, y: -hh })), ...along(b, len).map((x) => ({ x, y: hh }))]
    : [...along(a, len).map((y) => ({ x: -hw, y })), ...along(b, len).map((y) => ({ x: hw, y }))];
  if (ends >= 1) out.push(horizontal ? { x: -hw, y: 0 } : { x: 0, y: -hh });
  if (ends === 2) out.push(horizontal ? { x: hw, y: 0 } : { x: 0, y: hh });
  return out;
}

const STRUCT_CLASS: Record<Exclude<FloorKind, "table" | "zone" | "text">, string> = {
  wall: "fill-silver stroke-silver",
  bar: "fill-surface-3 stroke-border-strong",
  door: "fill-bg stroke-warning",
  window: "fill-info/30 stroke-info",
  pillar: "fill-border-strong stroke-border-strong",
  plant: "fill-success/35 stroke-success",
};

/** Couleurs du service en direct (état de la table). */
const LIVE_CLASS: Record<string, string> = {
  libre: "fill-surface-2 stroke-border-strong",
  reservee: "fill-accent/15 stroke-accent",
  attendue: "fill-warning/25 stroke-warning",
  retard: "fill-danger/20 stroke-danger",
  occupee: "fill-success/30 stroke-success",
};
export type LiveMark = { state: string; caption?: string | null; title?: string };

function Shape({ i, warn, live, picked }: { i: CanvasItem; warn: boolean; live?: LiveMark; picked?: boolean }) {
  const fs = (k: number, min: number, max: number) => Math.max(min, Math.min(max, Math.min(i.w, i.h) * k));
  if (i.kind === "table") {
    const stroke = warn ? "stroke-warning" : "stroke-border-strong";
    if (live) {
      const cls = LIVE_CLASS[live.state] ?? LIVE_CLASS.libre;
      return (
        <>
          {chairs(i).map((c, k) => (
            <circle key={k} cx={c.x} cy={c.y} r={10} className="fill-surface-3 stroke-border-strong" strokeWidth={2} />
          ))}
          {i.shape === "round" ? (
            <circle r={i.w / 2} className={cls} strokeWidth={picked ? 9 : 4} />
          ) : (
            <rect
              x={-i.w / 2}
              y={-i.h / 2}
              width={i.w}
              height={i.h}
              rx={6}
              className={cls}
              strokeWidth={picked ? 9 : 4}
            />
          )}
          <g transform={`rotate(${-i.rotation})`}>
            <text
              textAnchor="middle"
              dominantBaseline="central"
              y={live.caption ? -fs(0.12, 6, 14) : 0}
              className="fill-fg font-semibold"
              style={{ fontSize: fs(0.32, 16, 36) }}
            >
              {i.label}
            </text>
            {live.caption && (
              <text
                textAnchor="middle"
                dominantBaseline="central"
                y={fs(0.22, 12, 26)}
                className="fill-fg"
                style={{ fontSize: fs(0.17, 10, 18) }}
              >
                {live.caption}
              </text>
            )}
          </g>
        </>
      );
    }
    return (
      <>
        {chairs(i).map((c, k) => (
          <circle key={k} cx={c.x} cy={c.y} r={10} className="fill-surface-3 stroke-border-strong" strokeWidth={2} />
        ))}
        {i.shape === "round" ? (
          <circle r={i.w / 2} className={`fill-surface-2 ${stroke}`} strokeWidth={warn ? 5 : 3} />
        ) : (
          <rect
            x={-i.w / 2}
            y={-i.h / 2}
            width={i.w}
            height={i.h}
            rx={6}
            className={`fill-surface-2 ${stroke}`}
            strokeWidth={warn ? 5 : 3}
          />
        )}
        <g transform={`rotate(${-i.rotation})`}>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            y={-fs(0.08, 3, 10)}
            className="fill-fg font-semibold"
            style={{ fontSize: fs(0.3, 14, 34) }}
          >
            {i.label}
          </text>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            y={fs(0.24, 12, 26)}
            className="fill-muted"
            style={{ fontSize: fs(0.16, 9, 18) }}
          >
            {i.seats} pl.
          </text>
        </g>
      </>
    );
  }
  if (i.kind === "zone") {
    return (
      <>
        <rect
          x={-i.w / 2}
          y={-i.h / 2}
          width={i.w}
          height={i.h}
          rx={12}
          style={{ fill: i.color ?? "#3b82f6", fillOpacity: 0.1, stroke: i.color ?? "#3b82f6" }}
          strokeWidth={3}
          strokeDasharray="14 10"
        />
        {i.label && (
          <text
            x={-i.w / 2 + 14}
            y={-i.h / 2 + 14}
            dominantBaseline="hanging"
            style={{ fill: i.color ?? "#3b82f6", fontSize: 22 }}
            className="font-semibold"
          >
            {i.label}
          </text>
        )}
      </>
    );
  }
  if (i.kind === "text") {
    return (
      <>
        <rect x={-i.w / 2} y={-i.h / 2} width={i.w} height={i.h} fill="transparent" />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-muted font-medium"
          style={{ fontSize: Math.max(12, Math.min(60, i.h * 0.6)) }}
        >
          {i.label || "Texte"}
        </text>
      </>
    );
  }
  const cls = STRUCT_CLASS[i.kind];
  if (i.kind === "pillar" || i.kind === "plant") {
    return i.kind === "plant" ? (
      <>
        <circle r={Math.min(i.w, i.h) / 2} className={cls} strokeWidth={3} />
        <circle r={Math.min(i.w, i.h) / 5} className="fill-success/60" />
      </>
    ) : (
      <rect x={-i.w / 2} y={-i.h / 2} width={i.w} height={i.h} className={cls} strokeWidth={2} />
    );
  }
  if (i.kind === "door") {
    // Porte : battant et arc d'ouverture.
    return (
      <>
        <rect x={-i.w / 2} y={-i.h / 2} width={i.w} height={i.h} className={cls} strokeWidth={3} />
        <path
          d={`M ${-i.w / 2} ${-i.h / 2} A ${i.w} ${i.w} 0 0 1 ${i.w / 2} ${-i.h / 2 - i.w}`}
          className="fill-none stroke-warning/60"
          strokeWidth={2}
          strokeDasharray="6 6"
        />
        <line
          x1={-i.w / 2}
          y1={-i.h / 2}
          x2={-i.w / 2}
          y2={-i.h / 2 - i.w}
          className="stroke-warning"
          strokeWidth={3}
        />
      </>
    );
  }
  return (
    <>
      <rect
        x={-i.w / 2}
        y={-i.h / 2}
        width={i.w}
        height={i.h}
        rx={i.kind === "bar" ? 8 : 0}
        className={cls}
        strokeWidth={i.kind === "wall" ? 0 : 3}
      />
      {i.kind === "bar" && (
        <text
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-muted font-semibold"
          transform={`rotate(${-i.rotation})`}
          style={{ fontSize: Math.max(12, Math.min(28, Math.min(i.w, i.h) * 0.4)) }}
        >
          {i.label || "Bar"}
        </text>
      )}
    </>
  );
}

/**
 * Dessin d'une salle en SVG (unités : centimètres). Sans `onPointerDown` : simple aperçu.
 * `px` = pixels par centimètre à l'écran (taille des poignées).
 */
export function FloorCanvas({
  width,
  height,
  items,
  selected,
  overlaps,
  onItemPointerDown,
  onBackgroundPointerDown,
  svgRef,
  px = 1,
  className,
  title,
  style,
  live,
  onTableClick,
  picked,
}: {
  width: number;
  height: number;
  items: CanvasItem[];
  selected?: string | null;
  overlaps?: Set<string>;
  /** Service en direct : état de chaque table (clé = identifiant), table touchée et table choisie. */
  live?: Record<string, LiveMark>;
  onTableClick?: (key: string) => void;
  picked?: string | null;
  onItemPointerDown?: (e: ReactPointerEvent, key: string, handle: Handle) => void;
  onBackgroundPointerDown?: (e: ReactPointerEvent) => void;
  svgRef?: Ref<SVGSVGElement>;
  px?: number;
  className?: string;
  title?: string;
  style?: CSSProperties;
}) {
  const editable = !!onItemPointerDown;
  const sorted = [...items].sort((a, b) => layerOf(a.kind) - layerOf(b.kind));
  const sel = items.find((i) => i.key === selected);
  const hr = 11 / px,
    hit = 24 / px;
  return (
    <svg
      ref={svgRef}
      viewBox={`-20 -20 ${width + 40} ${height + 40}`}
      className={className}
      role="img"
      aria-label={title ?? "Plan de salle"}
      style={{ touchAction: editable ? "pan-x pan-y pinch-zoom" : undefined, ...style }}
    >
      <defs>
        <pattern id="floor-grid" width={50} height={50} patternUnits="userSpaceOnUse">
          <path d="M 50 0 L 0 0 0 50" className="fill-none stroke-border" strokeWidth={1} />
        </pattern>
        <pattern id="floor-grid-m" width={100} height={100} patternUnits="userSpaceOnUse">
          <rect width={100} height={100} fill="url(#floor-grid)" />
          <path d="M 100 0 L 0 0 0 100" className="fill-none stroke-border-strong/60" strokeWidth={1.5} />
        </pattern>
      </defs>
      <rect x={0} y={0} width={width} height={height} className="fill-surface" />
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        fill="url(#floor-grid-m)"
        onPointerDown={onBackgroundPointerDown}
      />
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        className="fill-none stroke-border-strong"
        strokeWidth={4}
        pointerEvents="none"
      />
      {sorted.map((i) => (
        <g
          key={i.key}
          transform={`translate(${i.x} ${i.y}) rotate(${i.rotation})`}
          data-item={i.kind}
          data-label={i.label ?? undefined}
          onPointerDown={editable ? (e) => onItemPointerDown!(e, i.key, "move") : undefined}
          {...(onTableClick && i.kind === "table"
            ? {
                role: "button",
                tabIndex: 0,
                "aria-label": `Table ${i.label ?? ""}${live?.[i.key] ? ` : ${live[i.key]!.title ?? live[i.key]!.state}` : ""}`,
                "data-state": live?.[i.key]?.state,
                onClick: () => onTableClick(i.key),
                onKeyDown: (e: ReactKeyboardEvent) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onTableClick(i.key);
                  }
                },
              }
            : {})}
          style={
            editable
              ? { cursor: "move", touchAction: "none" }
              : onTableClick && i.kind === "table"
                ? { cursor: "pointer" }
                : undefined
          }
        >
          <Shape
            i={i}
            warn={!!overlaps?.has(i.key)}
            live={i.kind === "table" ? live?.[i.key] : undefined}
            picked={picked === i.key}
          />
        </g>
      ))}
      {editable && sel && (
        <g transform={`translate(${sel.x} ${sel.y}) rotate(${sel.rotation})`} style={{ touchAction: "none" }}>
          <rect
            x={-sel.w / 2 - 6 / px}
            y={-sel.h / 2 - 6 / px}
            width={sel.w + 12 / px}
            height={sel.h + 12 / px}
            className="fill-none stroke-accent"
            strokeWidth={2 / px}
            strokeDasharray={`${6 / px} ${4 / px}`}
            pointerEvents="none"
          />
          <line
            x1={0}
            y1={-sel.h / 2 - 6 / px}
            x2={0}
            y2={-sel.h / 2 - 34 / px}
            className="stroke-accent"
            strokeWidth={2 / px}
            pointerEvents="none"
          />
          <g
            onPointerDown={(e) => onItemPointerDown!(e, sel.key, "rotate")}
            style={{ cursor: "grab" }}
            aria-label="Tourner"
          >
            <circle cx={0} cy={-sel.h / 2 - 34 / px} r={hit} fill="transparent" />
            <circle
              cx={0}
              cy={-sel.h / 2 - 34 / px}
              r={hr}
              className="fill-surface stroke-accent"
              strokeWidth={3 / px}
            />
          </g>
          <g
            onPointerDown={(e) => onItemPointerDown!(e, sel.key, "resize")}
            style={{ cursor: "nwse-resize" }}
            aria-label="Agrandir"
          >
            <circle cx={sel.w / 2 + 6 / px} cy={sel.h / 2 + 6 / px} r={hit} fill="transparent" />
            <rect
              x={sel.w / 2 + 6 / px - hr}
              y={sel.h / 2 + 6 / px - hr}
              width={hr * 2}
              height={hr * 2}
              rx={3 / px}
              className="fill-accent stroke-surface"
              strokeWidth={2 / px}
            />
          </g>
        </g>
      )}
    </svg>
  );
}
