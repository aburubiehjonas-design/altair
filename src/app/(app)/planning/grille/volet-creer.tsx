"use client";
/** Volet « Créer un shift / Créer une absence », ouvert par le bouton + d'une case. */
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { ABSENCE_KINDS } from "@/lib/team/planning";
import { quickSetAbsence } from "../actions";
import { type CellInfo, useGrid, useLive, cellKey } from "./etat";
import { useRun } from "./gestes";
import { NewShiftForm } from "./nouveau-shift";
import { NewAbsenceForm } from "./nouvelle-absence";

/** Volet « Créer un shift », ouvert par la case touchée. */
export function CreateHost() {
  const g = useGrid();
  const creating = useLive((l) => l.creating);
  if (!creating) return null;
  return (
    <CreateDrawer
      key={`${creating.employeeId}|${creating.team}|${creating.date}`}
      cell={creating}
      onClose={() => g.openCreate(null)}
      onType={() => {
        g.openCreate(null);
        g.setTyping(cellKey(creating));
      }}
    />
  );
}

function CreateDrawer({ cell, onClose, onType }: { cell: CellInfo; onClose: () => void; onType: () => void }) {
  const g = useGrid();
  const [tab, setTab] = useState<"shift" | "absence">("shift");
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-40" data-create-drawer>
      {/* Double-clic sur la case : le 1er clic ouvre ce volet, le 2e tombe sur ce fond → saisie des horaires dans la case. */}
      <button
        type="button"
        aria-label="Fermer"
        className="absolute inset-0 bg-fg/10"
        onClick={(e) => (e.detail >= 2 ? onType() : onClose())}
      />
      <div
        role="dialog"
        aria-label={tab === "shift" ? "Créer un shift" : "Créer une absence"}
        className="absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-border bg-surface shadow-pop"
      >
        <DialogKeyboard escape={false} />
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-fg">
              {tab === "shift" ? "Créer un shift" : "Créer une absence"}
            </h2>
            {g.publishLabel && (
              <span className="mt-1 inline-block rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
                {g.publishLabel}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mx-5 mt-4 grid grid-cols-2 rounded-full bg-surface-2 p-1 text-meta" role="tablist">
          {(["shift", "absence"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              disabled={t === "absence" && !g.employees.length}
              className={cn(
                "rounded-full py-1.5 font-medium",
                tab === t ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
              )}
            >
              {t === "shift" ? "Nouveau shift" : "Nouvelle absence"}
            </button>
          ))}
        </div>
        {tab === "shift" && cell.employeeId && g.favoriteAbsences.length > 0 && (
          <FavoriteAbsenceButtons cell={cell} onDone={onClose} />
        )}
        {tab === "shift" ? (
          <NewShiftForm cell={cell} onDone={onClose} />
        ) : (
          <NewAbsenceForm cell={cell} onDone={onClose} />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Absences en favori (v0.318) : un clic pose l'absence sur la journée de la case, sans ouvrir le formulaire. */
function FavoriteAbsenceButtons({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  return (
    <div className="mx-5 mt-3 flex flex-wrap items-center gap-1.5 text-xs" data-favorite-absences>
      <span className="text-muted">En un clic :</span>
      {g.favoriteAbsences.map((code) => (
        <button
          key={code}
          type="button"
          disabled={pending}
          onClick={() =>
            run(quickSetAbsence({ employeeId: cell.employeeId!, date: cell.date, kind: code }), (r) => {
              if (r.ok) onDone();
            })
          }
          className="rounded-full border border-border bg-surface-2 px-2.5 py-1 font-medium text-fg hover:border-border-strong disabled:opacity-50"
        >
          {ABSENCE_KINDS.find((k) => k.code === code)?.label ?? code}
        </button>
      ))}
    </div>
  );
}
