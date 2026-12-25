"use client";
/**
 * Glisser-déposer du planning à la souris : un shift se déplace vers un autre salarié ou un autre jour
 * (Alt ou Ctrl enfoncé au moment du dépôt = copie), un shift prédéfini se dépose sur une case,
 * et dans la vue Jour la barre d'un shift se fait glisser pour changer ses horaires (bord gauche = début, bord droit = fin).
 * Chaque dépôt passe par une action serveur qui refait tous les contrôles ; la page se met à jour ensuite.
 */
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { moveShiftDnd, type DndResult } from "./actions";
import { ValidatedMark } from "./validated-mark";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";

const TEMPLATE_MIME = "application/x-altair-template";
const FAVORITE_ABSENCE_MIME = "application/x-altair-favorite-absence";

function useDrop() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<DndResult | null>(null);
  const run = (p: Promise<DndResult>) =>
    start(async () => {
      const r = await gesteSansCoupure(p);
      setMsg(r);
      // v0.572 : plus de router.refresh() ici — l'action appelle déjà revalidatePath("/planning"), dont la réponse
      // apporte la page à jour ; le rafraîchissement en plus recalculait tout le planning une deuxième fois.
      window.setTimeout(() => setMsg(null), r.ok ? 1500 : 5000);
    });
  return { pending, msg, run };
}

export function DraggableTemplate({
  id,
  className,
  children,
  title,
}: {
  id: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      draggable
      data-template-id={id}
      title={title}
      className={cn("cursor-grab select-none active:cursor-grabbing", className)}
      onDragStart={(e) => {
        e.dataTransfer.setData(TEMPLATE_MIME, id);
        e.dataTransfer.effectAllowed = "copy";
      }}
    >
      {children}
    </span>
  );
}

/** Absence en favori (v0.318, « Repos hebdomadaire » par défaut) : se glisse sur la case d'un salarié comme un shift prédéfini. */
export function DraggableAbsence({
  kind,
  className,
  children,
  title,
}: {
  kind: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      draggable
      data-favorite-absence={kind}
      title={title}
      className={cn("cursor-grab select-none active:cursor-grabbing", className)}
      onDragStart={(e) => {
        e.dataTransfer.setData(FAVORITE_ABSENCE_MIME, kind);
        e.dataTransfer.effectAllowed = "copy";
      }}
    >
      {children}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const toHHMM = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`;
};
/** 09:30 → 9h30, comme sur la grille de la semaine. */
const hmOf = (m: number) => {
  const t = toHHMM(m);
  return `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;
};

/**
 * Barre d'un shift dans la frise du jour : glisser pour décaler (pas de 15 min), glisser le bord gauche pour changer le début,
 * le bord droit pour changer la fin (v0.285). Un simple clic ouvre le shift.
 */
export function TimelineBar({
  id,
  href,
  start,
  end,
  from,
  to,
  label,
  className,
  canEdit,
  validated,
}: {
  id: string;
  href: string;
  start: number;
  end: number;
  from: number;
  to: number;
  label: string;
  className?: string;
  canEdit: boolean;
  validated?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [delta, setDelta] = useState<{ s: number; e: number } | null>(null);
  const drag = useRef<{ x: number; mode: "move" | "start" | "end"; width: number; moved: boolean } | null>(null);
  const { pending, msg, run } = useDrop();
  const width = to - from;
  const clamp = (m: number) => Math.min(Math.max(m, from), to);
  const s0 = start + (delta?.s ?? 0),
    e0 = end + (delta?.e ?? 0);
  const left = `${((clamp(s0) - from) / width) * 100}%`,
    w = `${((clamp(e0) - clamp(s0)) / width) * 100}%`;
  const onDown = (mode: "move" | "start" | "end", ev: React.PointerEvent) => {
    if (!canEdit) return;
    ev.stopPropagation();
    const track = ref.current?.parentElement;
    if (!track) return;
    (ev.target as Element).setPointerCapture(ev.pointerId);
    drag.current = { x: ev.clientX, mode, width: track.getBoundingClientRect().width, moved: false };
  };
  const onMove = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const minutes = Math.round((((ev.clientX - d.x) / d.width) * width) / 15) * 15;
    if (minutes !== 0) d.moved = true;
    setDelta(
      d.mode === "move"
        ? { s: minutes, e: minutes }
        : d.mode === "start"
          ? { s: Math.min(minutes, end - start - 15), e: 0 }
          : { s: 0, e: Math.max(minutes, 15 - (end - start)) },
    );
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved || !delta || (delta.s === 0 && delta.e === 0)) {
      setDelta(null);
      if (!d.moved) router.push(href);
      return;
    }
    const ns = toHHMM(start + delta.s),
      ne = toHHMM(end + delta.e);
    // Réseau coupé compris : la barre revient aux horaires enregistrés, elle restait à l'endroit du dépôt.
    run(moveShiftDnd({ id, startTime: ns, endTime: ne }).finally(() => setDelta(null)));
  };
  return (
    <div
      ref={ref}
      data-timeline-shift={id}
      role={canEdit ? "button" : undefined}
      tabIndex={canEdit ? 0 : undefined}
      title={
        canEdit
          ? "Glisser pour décaler, bord gauche pour le début, bord droit pour la fin, clic pour ouvrir"
          : undefined
      }
      onKeyDown={(e) => {
        if (e.key === "Enter") router.push(href);
      }}
      onPointerDown={(ev) => onDown("move", ev)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        drag.current = null;
        setDelta(null);
      }}
      className={cn(
        "absolute inset-y-0 z-[1] flex touch-pan-y items-center overflow-hidden rounded-md border px-2.5 text-xs",
        canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-default",
        pending && "opacity-60",
        className,
      )}
      style={{ left, width: w }}
    >
      <span className="num pointer-events-none whitespace-nowrap">{delta ? `${hmOf(s0)} - ${hmOf(e0)}` : label}</span>
      {validated && <ValidatedMark className="pointer-events-none ml-1" />}
      {canEdit && (
        <span
          aria-hidden
          data-edge="start"
          onPointerDown={(ev) => onDown("start", ev)}
          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-md bg-fg/10 hover:bg-fg/25"
        />
      )}
      {canEdit && (
        <span
          aria-hidden
          data-edge="end"
          onPointerDown={(ev) => onDown("end", ev)}
          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md bg-fg/10 hover:bg-fg/25"
        />
      )}
      {msg && !msg.ok && (
        <span
          role="status"
          className="fixed bottom-4 right-4 z-50 max-w-sm rounded-tile border border-danger/25 bg-surface px-4 py-3 text-xs font-medium text-danger shadow-pop"
        >
          {msg.message}
        </span>
      )}
    </div>
  );
}
