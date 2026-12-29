"use client";
/** Un shift sur la grille : glisser, étirer par les bords, cocher, ouvrir. */
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { decalagePermis } from "@/lib/team/frise";
import { pageZoom } from "@/lib/web/page-zoom";
import { moveShiftDnd } from "../actions";
import { SHIFT_MIME, ORIGIN_MIME, useGrid, useLive, hover, setDragOrigin } from "./etat";
import { useRun } from "./gestes";
import { toMin, toHHMM, hmLabel, durLabel } from "./heures";
import { ShiftPopover } from "./fenetre-shift";

export type ShiftView = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  employeeId: string | null;
  team: string;
  validated: boolean;
  title: string;
  meals?: number;
};

export function ShiftCard({
  shift,
  className,
  children,
}: {
  shift: ShiftView;
  className?: string;
  children: ReactNode;
}) {
  const g = useGrid();
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const selecting = useLive((l) => l.selecting);
  const checked = useLive((l) => l.selected.has(shift.id));
  const copied = useLive((l) => l.copied === shift.id);
  const draggable = g.canManage && !selecting;
  const edge = useEdgeResize(shift);
  // La carte reste la même en passant en sélection : seule la case à cocher s'ajoute (avant, tous les shifts étaient refaits).
  const picking = selecting && g.canManage;
  const opens = g.canManage && !picking;
  return (
    <>
      <div
        role={opens ? "button" : undefined}
        tabIndex={opens ? 0 : undefined}
        draggable={draggable && !edge.active}
        data-shift-id={shift.id}
        data-copied={copied || undefined}
        title={shift.title}
        onMouseEnter={() => !picking && (hover.shift = shift.id)}
        onMouseLeave={() => hover.shift === shift.id && (hover.shift = null)}
        onClick={(e) => {
          // Lu au moment du toucher : pendant l'entrée en sélection, cette carte n'est peut-être pas encore redessinée.
          if (g.canManage && g.live.get().bar) {
            if (!(e.target instanceof HTMLInputElement)) g.toggle(shift.id);
            return;
          }
          if (edge.consumeClick()) return;
          if (g.canManage) setOpen(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (opens && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(e.currentTarget);
          }
        }}
        onDragStart={(e) => {
          if (edge.active) {
            e.preventDefault();
            return;
          }
          e.dataTransfer.setData(SHIFT_MIME, shift.id);
          e.dataTransfer.setData(ORIGIN_MIME, `${shift.employeeId ?? `equipe:${shift.team}`}|${shift.date}`);
          setDragOrigin(`${shift.employeeId ?? `equipe:${shift.team}`}|${shift.date}`);
          e.dataTransfer.setData("text/plain", shift.id);
          e.dataTransfer.effectAllowed = "copyMove";
        }}
        className={cn(
          className,
          "relative",
          draggable && "pl-drag",
          opens && "pl-hover",
          picking && "pl-pick",
          picking && checked && "ring-2 ring-danger",
          copied && !picking && "outline-2 outline-offset-2 outline-dashed outline-accent",
          edge.preview && "ring-2 ring-accent",
          edge.pending && "opacity-60",
        )}
      >
        {picking && (
          <input
            type="checkbox"
            checked={checked}
            onChange={() => g.toggle(shift.id)}
            aria-label={`Cocher le shift ${shift.title}`}
            className="absolute left-1.5 top-1.5 h-3.5 w-3.5"
          />
        )}
        {children}
        {draggable && (
          <>
            <span
              aria-hidden
              data-shift-edge="start"
              title="Glisser pour changer le début"
              {...edge.handle("start")}
              className="pl-edge pl-edge-s"
            />
            <span
              aria-hidden
              data-shift-edge="end"
              title="Glisser pour changer la fin"
              {...edge.handle("end")}
              className="pl-edge pl-edge-e"
            />
          </>
        )}
        {edge.preview && (
          <span
            role="status"
            data-shift-resize-preview
            className="num pointer-events-none absolute -top-7 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-0.5 text-xs font-semibold text-bg shadow-pop"
          >
            {hmLabel(edge.preview.startTime)} - {hmLabel(edge.preview.endTime)} ·{" "}
            {durLabel(edge.preview.minutes - shift.breakMinutes)}
          </span>
        )}
      </div>
      {open && <ShiftPopover shift={shift} anchor={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Pixels de souris pour un pas de 15 minutes quand on étire un shift sur la grille de la semaine. */
const PX_PER_STEP = 10;

/**
 * Étirer un shift par ses bords sur la grille de la semaine (v0.285) : bord gauche = début, bord droit = fin,
 * par pas de 15 minutes, horaires affichés pendant le geste, enregistrés au lâcher (mêmes contrôles serveur qu'un déplacement).
 */
function useEdgeResize(shift: ShiftView) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [preview, setPreview] = useState<{ startTime: string; endTime: string; minutes: number } | null>(null);
  const drag = useRef<{ x: number; side: "start" | "end"; s: number; e: number; moved: boolean } | null>(null);
  const [active, setActive] = useState(false);
  const swallow = useRef(false);
  const compute = (d: NonNullable<typeof drag.current>, clientX: number) => {
    const steps = Math.round((clientX - d.x) / pageZoom() / PX_PER_STEP),
      delta = steps * 15;
    const { s: ds, e: de } = decalagePermis(d.side, delta, { start: d.s, end: d.e });
    return { s: d.s + ds, e: d.e + de };
  };
  const handle = (side: "start" | "end") => ({
    onMouseDown: (ev: React.MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
    },
    onClick: (ev: React.MouseEvent) => {
      ev.stopPropagation();
    },
    onPointerDown: (ev: React.PointerEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
      if (ev.button !== 0) return;
      (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
      const s = toMin(shift.startTime);
      let e = toMin(shift.endTime);
      if (e <= s) e += 1440;
      drag.current = { x: ev.clientX, side, s, e, moved: false };
      setActive(true);
    },
    onPointerMove: (ev: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!ev.buttons) {
        drag.current = null;
        setActive(false);
        setPreview(null);
        return;
      }
      const r = compute(d, ev.clientX);
      if (r.s !== d.s || r.e !== d.e) d.moved = true;
      if (d.moved) setPreview({ startTime: toHHMM(r.s), endTime: toHHMM(r.e), minutes: r.e - r.s });
    },
    onPointerUp: (ev: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      setActive(false);
      if (!d) return;
      ev.stopPropagation();
      swallow.current = true;
      window.setTimeout(() => {
        swallow.current = false;
      }, 0);
      const r = compute(d, ev.clientX);
      if (r.s === d.s && r.e === d.e) {
        setPreview(null);
        return;
      }
      run(
        moveShiftDnd({
          id: shift.id,
          startTime: toHHMM(r.s),
          endTime: toHHMM(r.e),
          vu: g.history.seen(shift.id),
        }),
        () => setPreview(null),
      );
    },
    onPointerCancel: () => {
      drag.current = null;
      setActive(false);
      setPreview(null);
    },
  });
  return {
    handle,
    preview,
    active,
    pending,
    consumeClick: () => {
      const v = swallow.current;
      swallow.current = false;
      return v;
    },
  };
}
