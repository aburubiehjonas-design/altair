"use client";
/**
 * Glisser-déposer du planning à la souris : un shift se déplace vers un autre salarié ou un autre jour
 * (Alt ou Ctrl enfoncé au moment du dépôt = copie), un shift prédéfini se dépose sur une case,
 * et dans la vue Jour la barre d'un shift se fait glisser pour changer ses horaires (bord droit = fin).
 * Chaque dépôt passe par une action serveur qui refait tous les contrôles ; la page se met à jour ensuite.
 */
import { useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { dropTemplateDnd, moveShiftDnd, type DndResult } from "./actions";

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

/** `version` (MET-007) : version du shift affiché ; le dépôt est refusé si un collègue l'a modifié entre-temps. */
export function DraggableShift({ id, version, href, className, title, children }: { id: string; version: string; href: string; className?: string; title?: string; children: ReactNode }) {
  return (
    <Link href={href} draggable data-shift-id={id} title={title} className={cn("cursor-grab active:cursor-grabbing", className)}
      onDragStart={(e) => { e.dataTransfer.setData(SHIFT_MIME, `${id}|${version}`); e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "copyMove"; }}>
      {children}
    </Link>
  );
}

export function DraggableTemplate({ id, className, children, title }: { id: string; className?: string; title?: string; children: ReactNode }) {
  return (
    <span draggable data-template-id={id} title={title} className={cn("cursor-grab select-none active:cursor-grabbing", className)}
      onDragStart={(e) => { e.dataTransfer.setData(TEMPLATE_MIME, id); e.dataTransfer.effectAllowed = "copy"; }}>
      {children}
    </span>
  );
}

/** Case du planning (salarié ou « à pourvoir » d'une équipe, un jour) qui accepte un shift ou un shift prédéfini. */
export function DropCell({ employeeId, team, date, className, children, disabled }: { employeeId: string | null; team: string; date: string; className?: string; children: ReactNode; disabled?: boolean }) {
  const [over, setOver] = useState(false);
  const { pending, msg, run } = useDrop();
  const accepts = (t: DataTransfer) => t.types.includes(SHIFT_MIME) || t.types.includes(TEMPLATE_MIME);
  return (
    <td className={cn(className, over && "outline-2 -outline-offset-2 outline-dashed outline-accent", pending && "opacity-60")} data-drop={`${employeeId ?? `equipe:${team}`}|${date}`}
      onDragOver={(e) => {
        if (disabled || !accepts(e.dataTransfer)) return;
        e.preventDefault();
        // Un shift prédéfini n'autorise que la copie : annoncer « move » ferait refuser le dépôt par le navigateur.
        e.dataTransfer.dropEffect = e.dataTransfer.types.includes(TEMPLATE_MIME) || e.altKey || e.ctrlKey || e.metaKey ? "copy" : "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (disabled) return;
        const [shiftId, version] = e.dataTransfer.getData(SHIFT_MIME).split("|"), templateId = e.dataTransfer.getData(TEMPLATE_MIME);
        if (!shiftId && !templateId) return;
        e.preventDefault();
        if (templateId) run(dropTemplateDnd({ templateId, employeeId, team, date }));
        else run(moveShiftDnd({ id: shiftId!, version: version || null, employeeId, team, date, copy: e.altKey || e.ctrlKey || e.metaKey }));
      }}>
      {children}
      {msg && <p role="status" className={cn("mt-1 text-[11px]", msg.ok ? "text-success" : "text-danger")}>{msg.message}</p>}
    </td>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const toHHMM = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; };

/**
 * Barre d'un shift dans la frise du jour : glisser pour décaler (pas de 15 min), glisser le bord droit pour changer la fin.
 * Un simple clic ouvre le shift.
 */
export function TimelineBar({ id, version, href, start, end, from, to, label, className, canEdit }: { id: string; version: string; href: string; start: number; end: number; from: number; to: number; label: string; className?: string; canEdit: boolean }) {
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
    run(moveShiftDnd({ id, version, startTime: ns, endTime: ne }).then((r) => { setDelta(null); return r; }));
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
