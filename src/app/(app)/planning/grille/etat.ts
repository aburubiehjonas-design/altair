"use client";
/** Données communes de la grille : contexte, case survolée, case de départ du glisser, types de la mémoire « Annuler ». */
import { type LeaveRule } from "../holiday-hint";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { ArmedPhoto, UndoEntry } from "@/lib/team/grid-memory";
import { type GridLive, type GridStore as Store } from "@/lib/team/grid-store";
import type { AilleursPack } from "@/lib/team/ailleurs-pack";
import { type DndResult } from "../actions";

export const SHIFT_MIME = "application/x-altair-shift";

export const TEMPLATE_MIME = "application/x-altair-template";

export const FAVORITE_ABSENCE_MIME = "application/x-altair-favorite-absence";

export const ABSENCE_MIME = "application/x-altair-absence";

/** Case de départ d'un shift ou d'une absence glissé : un dépôt sur la même case ne fait rien. */
export const ORIGIN_MIME = "application/x-altair-origin";

export type Template = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  resumeStart?: string | null;
  resumeEnd?: string | null;
  breakMinutes: number;
  team: string | null;
  cls: string;
  meals?: number;
  /** Étiquette et couleur posées sur le shift, comme au glisser. */
  tag?: string | null;
  color?: string | null;
};

export type Person = { id: string; name: string; team: string };

export type Day = { date: string; label: string };

export type CellInfo = {
  employeeId: string | null;
  employeeName: string | null;
  team: string;
  date: string;
  dateLabel: string;
  hasAbsence: boolean;
};

type GridStore = Store<CellInfo>;

/** Geste en attente de son effet : photo d'avant, message du serveur, puis changement retenu. */
export type Armed = ArmedPhoto & {
  message: string | null;
  /** Dernier changement vu sur la semaine, collègues compris ; `own` en garde la part de ce geste, une fois connue. */
  entry: UndoEntry | null;
  own: ((e: UndoEntry) => UndoEntry | null) | null;
};

export type History = {
  arm: () => Armed | null;
  settle: (a: Armed, r: DndResult) => void;
  /** Fenêtre « Modifier le shift » : la réussite redirige sans rien rendre, le message est donc donné d'avance. */
  expect: (message: string, own: NonNullable<Armed["own"]>) => () => void;
  /** Le shift tel que la grille le montre (`shiftVu`), vide s'il n'est pas dans la semaine affichée. */
  seen: (id: string) => string;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  pending: boolean;
};

type HistoryActions = Omit<History, "canUndo" | "canRedo" | "pending">;

export type GridCtx = {
  leaveRule: LeaveRule;
  establishmentId: string;
  canManage: boolean;
  templates: Template[];
  moreHref: (q: string) => string;
  favoriteAbsences: string[];
  employees: Person[];
  /** Ce que chacun a déjà dans les autres restaurants (tour 244). */
  ailleurs: AilleursPack | null;
  days: Day[];
  publishLabel: string | null;
  openCreate: (cell: CellInfo | null) => void;
  setSelecting: (v: boolean) => void;
  toggle: (id: string) => void;
  /** Lot 2 (audit RH 20/12) : Annuler / Rétablir, copier-coller, horaires tapés dans la case. */
  history: HistoryActions;
  setCopied: (id: string | null) => void;
  setTyping: (key: string | null) => void;
  live: GridStore;
};

export const Ctx = createContext<GridCtx | null>(null);

export const useGrid = () => useContext(Ctx)!;

/**
 * Ce qui change au fil des gestes, à part des données communes (audit 360°, C02-023) : dans le contexte, ouvrir « + » ou
 * cocher un shift redessinait toutes les cases et tous les shifts de la semaine (0,8 s sur un téléphone lent, 42 salariés).
 * Chaque case ne lit que sa part (`useLive`) et n'est redessinée que si cette part change.
 */
export const useLive = <T>(pick: (l: GridLive<CellInfo>) => T): T => {
  const { live } = useGrid();
  const get = () => pick(live.get());
  return useSyncExternalStore(live.subscribe, get, get);
};

/** État des boutons « Annuler » et « Rétablir », lu par eux seuls. */
export const HistoryCtx = createContext({ canUndo: false, canRedo: false, pending: false });

export const cellKey = (c: { employeeId: string | null; team: string; date: string }) =>
  `${c.employeeId ?? `equipe:${c.team}`}|${c.date}`;

/** Shift et case sous la souris : cible de Ctrl+C / Ctrl+V. */
export const hover: { shift: string | null; cell: CellInfo | null } = { shift: null, cell: null };

/** Case d'origine du glisser en cours (même page) : on n'y affiche pas les deux moitiés. */
export let dragOrigin: string | null = null;

export function setDragOrigin(k: string | null) {
  dragOrigin = k;
}

if (typeof window !== "undefined")
  for (const t of ["dragend", "drop"]) window.addEventListener(t, () => setDragOrigin(null), true);
