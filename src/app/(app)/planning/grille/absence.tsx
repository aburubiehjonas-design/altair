"use client";
/** Bande de repos ou d'absence. */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { quickRemoveAbsences, type DndResult } from "../actions";
import { ABSENCE_MIME, ORIGIN_MIME, useGrid, setDragOrigin } from "./etat";
import { useRun } from "./gestes";
import { Popover, btnGhost } from "./fenetre";

export type AbsenceView = {
  ids: string[];
  date: string;
  label: string;
  first: boolean;
  last: boolean;
  employeeId: string;
  employeeName: string;
  kind: string;
};

/** Bande de repos ou d'absence : se glisse vers un autre jour ou un autre salarié (tout le bloc suit), un clic ouvre les actions. */
export function AbsenceBar({ a, className, children }: { a: AbsenceView; className?: string; children: ReactNode }) {
  const g = useGrid();
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const { pending, run } = useRun();
  const done = (r: DndResult) => {
    if (r.ok) setOpen(null);
  };
  return (
    <>
      <div
        role={g.canManage ? "button" : undefined}
        tabIndex={g.canManage ? 0 : undefined}
        draggable={g.canManage}
        data-absence={a.kind}
        title={a.label}
        aria-label={`${a.label} · ${a.employeeName}`}
        onClick={(e) => {
          if (g.canManage) setOpen(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (g.canManage && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(e.currentTarget);
          }
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData(ABSENCE_MIME, JSON.stringify({ ids: a.ids, date: a.date }));
          e.dataTransfer.setData(ORIGIN_MIME, `${a.employeeId}|${a.date}`);
          setDragOrigin(`${a.employeeId}|${a.date}`);
          e.dataTransfer.effectAllowed = "copyMove";
        }}
        className={cn(className, g.canManage && "cursor-grab active:cursor-grabbing", pending && "opacity-60")}
      >
        {children}
      </div>
      {open && (
        <Popover anchor={open} onClose={() => setOpen(null)} label={`${a.label} · ${a.employeeName}`}>
          <div className="space-y-2" data-absence-popover>
            <p className="text-xs text-muted">
              Glissez la bande sur un autre jour ou un autre salarié pour la déplacer (Alt ou Ctrl : copier).
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => run(quickRemoveAbsences(a.ids), done)}
                className={cn(btnGhost, "text-danger")}
              >
                Retirer{a.ids.length > 1 ? ` les ${a.ids.length} jours` : ""}
              </button>
              <Link
                href={g.moreHref(`absence=${a.employeeId}&date=${a.date}`)}
                scroll={false}
                onClick={() => setOpen(null)}
                className="self-center text-xs text-accent hover:underline"
              >
                Plus d&apos;options
              </Link>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
