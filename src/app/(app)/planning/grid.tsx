"use client";
/**
 * Grille de la semaine (v0.208) : tout se fait sur place, sans changer de page.
 * - glisser un shift vers un autre jour ou un autre salarié (Alt ou Ctrl : copier) ;
 * - glisser un repos ou un congé (tout le bloc de jours suit) ;
 * - glisser un horaire type sur une case ;
 * - cliquer une case vide, un shift ou une absence : petite fenêtre d'édition rapide.
 * Chaque action passe par une action serveur qui refait tous les contrôles (droits, établissement, mois clos, HCR),
 * puis la grille se met à jour sans remonter en haut de la page.
 */
import { type LeaveRule } from "./holiday-hint";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createGridStore } from "@/lib/team/grid-store";
import { type PackedShiftState, unpackShiftStates } from "@/lib/team/shift-state-pack";
import { type Template, type Person, type Day, type CellInfo, type GridCtx, Ctx, HistoryCtx } from "./grille/etat";
import type { AilleursPack } from "@/lib/team/ailleurs-pack";
import { useHistory, GridKeys } from "./grille/historique";
import { CreateHost } from "./grille/volet-creer";

/** Fournit à toutes les cases les données communes (horaires types, établissement) sans les répéter dans chaque case. */
export function PlanningGrid({
  establishmentId,
  canManage,
  templates,
  favoriteAbsences = [],
  leaveRule = null,
  baseHref,
  employees,
  ailleurs = null,
  days,
  publishLabel,
  undoState = [],
  children,
}: {
  establishmentId: string;
  canManage: boolean;
  templates: Template[];
  favoriteAbsences?: string[];
  baseHref: string;
  /** Unité des congés et département : jours fériés compris dans un congé posé. */
  leaveRule?: LeaveRule;
  employees: Person[];
  ailleurs?: AilleursPack | null;
  days: Day[];
  publishLabel: string | null;
  /** État des shifts de la semaine (gestionnaires seulement), pour « Annuler », en forme compacte (shift-state-pack). */
  undoState?: PackedShiftState[];
  children: ReactNode;
}) {
  const [live] = useState(() => createGridStore<CellInfo>());
  useLayoutEffect(() => live.leave(), [live, establishmentId]);
  const undoFull = useMemo(() => unpackShiftStates(establishmentId, undoState), [establishmentId, undoState]);
  const { canUndo, canRedo, pending, ...actions } = useHistory(
    establishmentId,
    days[0]?.date ?? "",
    undoFull,
    canManage,
  );
  // Mêmes fonctions d'un rendu à l'autre : un changement d'historique ne redessine pas la grille.
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const value = useMemo<GridCtx>(
    () => ({
      establishmentId,
      canManage,
      templates,
      favoriteAbsences,
      leaveRule,
      moreHref: (q) => `${baseHref}&${q}`,
      employees,
      ailleurs,
      days,
      publishLabel,
      openCreate: (creating) => live.set({ creating }),
      setSelecting: (on) => live.select(on),
      toggle: (id) => live.toggle(id),
      history: {
        arm: () => latest.current.arm(),
        settle: (a, r) => latest.current.settle(a, r),
        expect: (m, own) => latest.current.expect(m, own),
        seen: (id) => latest.current.seen(id),
        undo: () => latest.current.undo(),
        redo: () => latest.current.redo(),
      },
      setCopied: (copied) => live.set({ copied }),
      setTyping: (typing) => live.set({ typing }),
      live,
    }),
    [
      establishmentId,
      canManage,
      templates,
      favoriteAbsences,
      leaveRule,
      baseHref,
      employees,
      ailleurs,
      days,
      publishLabel,
      live,
    ],
  );
  const undoButtons = useMemo(() => ({ canUndo, canRedo, pending }), [canUndo, canRedo, pending]);
  return (
    <Ctx.Provider value={value}>
      <HistoryCtx.Provider value={undoButtons}>
        {children}
        {canManage && <GridKeys />}
        <CreateHost />
      </HistoryCtx.Provider>
    </Ctx.Provider>
  );
}
