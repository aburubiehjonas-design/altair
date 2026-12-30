"use client";
/** Un geste de la grille : l'envoi au serveur, son message en bas de l'écran, sa place dans « Annuler ». */
import { useContext, useEffect, useState, useTransition } from "react";
import { cn } from "@/components/ui/cn";
import { moveShiftDnd, type DndResult } from "../actions";
import { estCoupureReseau, gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { formPart } from "@/lib/team/grid-memory";
import { type CellInfo, type GridCtx, Ctx } from "./etat";

type ToastMsg = DndResult & { undo?: () => void };

const toastListeners = new Set<(r: ToastMsg) => void>();

export function toast(r: ToastMsg) {
  for (const l of toastListeners) l(r);
}

export function PlanningToast() {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    let t: number | undefined;
    const l = (r: ToastMsg) => {
      setMsg(r);
      window.clearTimeout(t);
      t = window.setTimeout(() => setMsg(null), r.undo ? 6000 : r.ok ? 1800 : 6000);
    };
    toastListeners.add(l);
    return () => {
      toastListeners.delete(l);
      window.clearTimeout(t);
    };
  }, []);
  if (!msg) return null;
  return (
    <p
      role="status"
      data-planning-toast
      className={cn(
        // La réponse à « Publier » prend la même place : « Annuler » monte au-dessus, jamais caché.
        "[body:has([data-publish-result])_&]:mb-20 fixed bottom-[calc(var(--tabbar-h)+0.75rem)] left-1/2 z-50 flex w-max max-w-[min(28rem,calc(100vw-2rem))] lg:bottom-5 -translate-x-1/2 items-center gap-3 rounded-xl border bg-surface px-4 py-2.5 text-meta font-medium shadow-pop",
        msg.ok ? "border-success/30 text-success" : "border-danger/30 text-danger",
      )}
    >
      {msg.message}
      {msg.undo && (
        <button
          type="button"
          data-toast-undo
          onClick={() => {
            msg.undo?.();
            setMsg(null);
          }}
          className="font-semibold text-accent underline-offset-2 hover:underline"
        >
          Annuler
        </button>
      )}
    </p>
  );
}

export function useRun() {
  const [pending, start] = useTransition();
  const h = useContext(Ctx)?.history;
  const run = (p: Promise<DndResult>, after?: (r: DndResult) => void) => {
    const token = h?.arm();
    start(async () => {
      const r = await gesteSansCoupure(p);
      toast(r);
      if (token) h?.settle(token, r);
      // v0.572 : plus de router.refresh() ici — l'action appelle déjà revalidatePath("/planning"), dont la réponse
      // apporte la page à jour ; le rafraîchissement en plus recalculait tout le planning une deuxième fois.
      after?.(r);
    });
  };
  return { pending, run };
}

/**
 * Formulaire de la fenêtre « Modifier le shift » : le changement entre dans la mémoire de « Annuler », comme un geste de la
 * grille (audit 360°, C02-020). Un refus rend un état : rien à annuler. Hors de la grille (vue Mois), l'action reste telle quelle.
 */
export function useAnnulable() {
  const h = useContext(Ctx)?.history;
  return <S,>(action: (s: S, f: FormData) => Promise<S>, message: string) =>
    async (s: S, f: FormData): Promise<S> => {
      const v = (k: string) => String(f.get(k) ?? "");
      const cell = { id: v("id"), employeeId: v("employeeId"), team: v("team"), date: v("date") };
      const drop = h?.expect(message, (e) => formPart(e, cell));
      try {
        const r = await action(s, f);
        drop?.();
        return r;
      } catch (e) {
        // Réseau coupé : rien n'a changé. Toute autre sortie est la redirection d'une réussite.
        if (estCoupureReseau(e)) drop?.();
        throw e;
      }
    };
}

export function pasteShift(g: GridCtx, run: ReturnType<typeof useRun>["run"], cell: CellInfo) {
  const { copied } = g.live.get();
  if (!copied) return;
  run(moveShiftDnd({ id: copied, employeeId: cell.employeeId, team: cell.team, date: cell.date, copy: true }));
}
