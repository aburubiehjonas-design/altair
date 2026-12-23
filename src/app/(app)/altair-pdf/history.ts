/** Annuler et rétablir dans l'éditeur AltairPDF. Règles pures ; le crochet React est en bas. */
import { useCallback, useState } from "react";

export interface History<T> {
  past: T[];
  now: T;
  future: T[];
  /** Geste en cours (frappe d'un texte) : ses étapes ne comptent que pour un seul « annuler ». */
  tag: string | null;
}

export const LIMIT = 100;
export const startHistory = <T>(now: T): History<T> => ({ past: [], now, future: [], tag: null });

export function change<T>(h: History<T>, next: T, tag: string | null = null): History<T> {
  if (next === h.now) return h;
  if (tag !== null && tag === h.tag) return { ...h, now: next, future: [] };
  return { past: [...h.past, h.now].slice(-LIMIT), now: next, future: [], tag };
}
export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future], tag: null };
}
export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1), tag: null };
}

export interface EditHistory<T> {
  value: T;
  canUndo: boolean;
  canRedo: boolean;
  /** `tag` : même geste que le précédent (frappe, flèches), un seul « annuler ». */
  set: (fn: (cur: T) => T, tag?: string) => void;
  undo: () => void;
  redo: () => void;
  reset: (v: T) => void;
}

export function useHistory<T>(first: T): EditHistory<T> {
  const [h, setH] = useState(() => startHistory(first));
  return {
    value: h.now,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
    set: useCallback((fn: (cur: T) => T, tag?: string) => setH((c) => change(c, fn(c.now), tag ?? null)), []),
    undo: useCallback(() => setH(undo), []),
    redo: useCallback(() => setH(redo), []),
    reset: useCallback((v: T) => setH(startHistory(v)), []),
  };
}
