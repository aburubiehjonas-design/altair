"use client";
/**
 * Glisser-déposer du planning à la souris : un shift se déplace vers un autre salarié ou un autre jour
 * (Alt ou Ctrl enfoncé au moment du dépôt = copie), un shift prédéfini se dépose sur une case,
 * et dans la vue Jour la barre d'un shift se fait glisser pour changer ses horaires (bord droit = fin).
 * Chaque dépôt passe par une action serveur qui refait tous les contrôles ; la page se met à jour ensuite.
 */
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { moveShiftDnd, type DndResult } from "./actions";

const SHIFT_MIME = "application/x-altair-shift";
const TEMPLATE_MIME = "application/x-altair-template";

function useDrop() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<DndResult | null>(null);
  const run = (p: Promise<DndResult>) => start(async () => {
    const r = await p;
    setMsg(r);
    if (r.ok) router.refresh();
    window.setTimeout(() => setMsg(null), r.ok ? 1500 : 5000);
  });
  return { pending, msg, run };
}

export function DraggableTemplate({ id, className, children, title }: { id: string; className?: string; title?: string; children: ReactNode }) {
  return (
    <span draggable data-template-id={id} title={title} className={cn("cursor-grab select-none active:cursor-grabbing", className)}
      onDragStart={(e) => { e.dataTransfer.setData(TEMPLATE_MIME, id); e.dataTransfer.effectAllowed = "copy"; }}>
      {children}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const toHHMM = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; };

/**
 * Barre d'un shift dans la frise du jour : glisser pour décaler (pas de 15 min), glisser le bord droit pour changer la fin.
 * Un simple clic ouvre le shift.
 */
export function TimelineBar({ id, href, start, end, from, to, label, className, canEdit }: { id: string; href: string; start: number; end: number; from: number; to: number; label: string; className?: string; canEdit: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [delta, setDelta] = useState<{ s: number; e: number } | null>(null);
  const drag = useRef<{ x: number; mode: "move" | "end"; width: number; moved: boolean } | null>(null);
  const { pending, msg, run } = useDrop();
  const width = to - from;
  const clamp = (m: number) => Math.min(Math.max(m, from), to);
  const s0 = start + (delta?.s ?? 0), e0 = end + (delta?.e ?? 0);
  const left = `${(clamp(s0) - from) / width * 100}%`, w = `${(clamp(e0) - clamp(s0)) / width * 100}%`;
  const onDown = (mode: "move" | "end") => (ev: React.PointerEvent) => {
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
    const minutes = Math.round(((ev.clientX - d.x) / d.width) * width / 15) * 15;
    if (minutes !== 0) d.moved = true;
    setDelta(d.mode === "move" ? { s: minutes, e: minutes } : { s: 0, e: Math.max(minutes, 30 - (end - start)) });
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved || !delta || (delta.s === 0 && delta.e === 0)) { setDelta(null); if (!d.moved) router.push(href); return; }
    const ns = toHHMM(start + delta.s), ne = toHHMM(end + delta.e);
    run(moveShiftDnd({ id, startTime: ns, endTime: ne }).then((r) => { setDelta(null); return r; }));
  };
  return (
    <div ref={ref} data-timeline-shift={id} role={canEdit ? "button" : undefined} tabIndex={canEdit ? 0 : undefined}
      title={canEdit ? "Glisser pour décaler, bord droit pour changer la fin, clic pour ouvrir" : undefined}
      onKeyDown={(e) => { if (e.key === "Enter") router.push(href); }}
      onPointerDown={onDown("move")} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDelta(null); }}
      className={cn("absolute inset-y-0 flex touch-none items-center overflow-hidden rounded-md border px-1.5 text-[11px]", canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-default", pending && "opacity-60", className)}
      style={{ left, width: w }}>
      <span className="num pointer-events-none whitespace-nowrap">{delta ? `${toHHMM(s0)}–${toHHMM(e0)}` : label}</span>
      {canEdit && <span aria-hidden onPointerDown={onDown("end")} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-fg/10" />}
      {msg && !msg.ok && <span role="status" className="fixed bottom-4 right-4 z-50 max-w-sm rounded-[14px] border border-danger/25 bg-surface px-4 py-3 text-xs font-medium text-danger shadow-pop">{msg.message}</span>}
    </div>
  );
}
