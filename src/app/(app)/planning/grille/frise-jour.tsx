"use client";
/** Ligne d'un salarié dans la vue jour : dessiner un shift. */
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { quickSaveShift } from "../actions";
import { type CellInfo, useGrid } from "./etat";
import { MINUIT } from "@/lib/team/frise";
import { toast, useRun } from "./gestes";
import { pad2, toHHMM, hmLabel, durLabel } from "./heures";

/**
 * Ligne d'un salarié dans la frise du jour (v0.285) : glisser sur une zone vide dessine un nouveau shift
 * (pas de 15 min, enregistré au lâcher) ; un simple clic ouvre le volet « Nouveau shift ».
 * Les barres des shifts (enfants) se déplacent et s'étirent elles-mêmes.
 */
export function DayTrack({
  cell,
  from,
  to,
  note,
  children,
}: {
  cell: CellInfo;
  from: number;
  to: number;
  note?: string | null;
  children?: ReactNode;
}) {
  const g = useGrid();
  const { pending, run } = useRun();
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; left: number; width: number; moved: boolean } | null>(null);
  const [draw, setDraw] = useState<{ s: number; e: number } | null>(null);
  const canEdit = g.canManage;
  const at = (clientX: number, d: NonNullable<typeof drag.current>) => {
    const m = from + ((clientX - d.left) / d.width) * (to - from);
    return Math.min(Math.max(Math.round(m / 15) * 15, from), to);
  };
  const range = (clientX: number, d: NonNullable<typeof drag.current>) => {
    const a = at(d.x0, d),
      b = at(clientX, d);
    return { s: Math.min(a, b), e: Math.max(a, b) };
  };
  const pct = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  const hours: number[] = [];
  for (let h = Math.ceil(from / 120) * 120; h < to; h += 120) if (h > from) hours.push(h);
  return (
    <div
      ref={ref}
      data-day-track={`${cell.employeeId ?? `equipe:${cell.team}`}|${cell.date}`}
      title={canEdit ? "Glisser sur une zone vide pour dessiner un shift, clic pour en ajouter un" : undefined}
      className={cn(
        "relative h-8 touch-pan-y rounded-md bg-surface-2",
        canEdit && "cursor-crosshair",
        pending && "opacity-60",
      )}
      onPointerDown={(ev) => {
        if (!canEdit || ev.button !== 0) return;
        const t = ev.target as HTMLElement;
        if (t !== ev.currentTarget && t.dataset.trackBg === undefined) return;
        const r = ev.currentTarget.getBoundingClientRect();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        drag.current = { x0: ev.clientX, left: r.left, width: r.width, moved: false };
      }}
      onPointerMove={(ev) => {
        const d = drag.current;
        if (!d) return;
        if (!ev.buttons) {
          drag.current = null;
          setDraw(null);
          return;
        }
        const r = range(ev.clientX, d);
        if (r.e - r.s >= 15) {
          d.moved = true;
          setDraw(r);
        }
      }}
      onPointerUp={(ev) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        const r = range(ev.clientX, d);
        if (!d.moved || r.e - r.s < 15) {
          setDraw(null);
          g.openCreate(cell);
          return;
        }
        // Enregistré sur ce jour, il commencerait au petit matin, 24 heures trop tôt (C11-188).
        if (r.s >= MINUIT) {
          setDraw(null);
          toast({ ok: false, message: "Ce shift commence après minuit : dessinez-le sur le jour suivant." });
          return;
        }
        const hh = (m: number) => {
          const x = ((m % 1440) + 1440) % 1440;
          return `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
        };
        run(
          quickSaveShift({
            establishmentId: g.establishmentId,
            employeeId: cell.employeeId,
            team: cell.employeeId ? null : cell.team,
            date: cell.date,
            startTime: hh(r.s),
            endTime: hh(r.e),
            breakMinutes: "",
            tag: "",
          }),
          () => setDraw(null),
        );
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDraw(null);
      }}
    >
      {hours.map((h) => (
        <span
          key={h}
          aria-hidden
          data-track-bg
          className="absolute inset-y-0 w-px bg-border/70"
          style={{ left: pct(h) }}
        />
      ))}
      {note && (
        <span
          data-track-bg
          className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs italic text-muted"
        >
          {note}
        </span>
      )}
      {children}
      {draw && (
        <div
          data-track-draw
          className="num pointer-events-none absolute inset-y-0 z-[2] flex items-center justify-center overflow-hidden whitespace-nowrap rounded-md border-2 border-dashed border-accent bg-accent/15 text-xs font-semibold text-accent"
          style={{ left: pct(draw.s), width: pct(from + draw.e - draw.s) }}
        >
          {hmLabel(toHHMM(draw.s))} - {hmLabel(toHHMM(draw.e))} · {durLabel(draw.e - draw.s)}
        </div>
      )}
    </div>
  );
}
