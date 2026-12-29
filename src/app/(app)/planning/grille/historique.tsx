"use client";
/** « Annuler » et « Rétablir » : mémoire des changements, raccourcis du clavier, boutons de la barre. */
import { type UndoEntry, changeSince, ownPart } from "@/lib/team/grid-memory";
import { useContext, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { ShiftState } from "@/lib/services/team/planning-retablir";
import { undoShiftsDnd } from "../actions";
import { shiftVu } from "@/lib/team/planning";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { type Armed, type History, useGrid, HistoryCtx, hover } from "./etat";
import { toast, useRun, pasteShift } from "./gestes";

/**
 * Mémoire des changements de la grille : chaque action (glisser, fenêtre rapide, coller, supprimer…) compare l'état
 * des shifts de la semaine avant et après ; « Annuler » remet l'état d'avant, « Rétablir » celui d'après. Les absences
 * ne sont pas concernées. 50 changements au plus ; tout passe par le serveur, avec les contrôles habituels.
 */
export function useHistory(establishmentId: string, week: string, state: ShiftState[], enabled: boolean): History {
  // Photo de la semaine affichée, mise à jour après chaque rendu venu du serveur (lue seulement dans les événements).
  const now = useRef(new Map<string, ShiftState>());
  const armed = useRef<Armed | null>(null);
  const screen = `${establishmentId}|${week}`;
  const shown = useRef(screen);
  // Mémoire propre à l'établissement affiché : changer d'établissement repart d'une mémoire vide.
  const [mem, setMem] = useState<{ est: string; undo: UndoEntry[]; redo: UndoEntry[] }>({
    est: establishmentId,
    undo: [],
    redo: [],
  });
  const undoS = mem.est === establishmentId ? mem.undo : [];
  const redoS = mem.est === establishmentId ? mem.redo : [];
  const setUndoS = (f: (u: UndoEntry[]) => UndoEntry[]) =>
    setMem((m) => ({
      est: establishmentId,
      undo: f(m.est === establishmentId ? m.undo : []),
      redo: m.est === establishmentId ? m.redo : [],
    }));
  const setRedoS = (f: (u: UndoEntry[]) => UndoEntry[]) =>
    setMem((m) => ({
      est: establishmentId,
      undo: m.est === establishmentId ? m.undo : [],
      redo: f(m.est === establishmentId ? m.redo : []),
    }));
  const stacks = useRef({ undo: undoS, redo: redoS });
  useLayoutEffect(() => {
    stacks.current = { undo: undoS, redo: redoS };
  });
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const apply = (redo: boolean) => {
    const list = redo ? stacks.current.redo : stacks.current.undo;
    const e = list[list.length - 1];
    if (!e || busy.current) return;
    busy.current = true;
    armed.current = null;
    const put = redo ? e.after : e.before;
    const keep = new Set(put.map((x) => x.id));
    const remove = (redo ? e.before : e.after).filter((x) => !keep.has(x.id)).map((x) => x.id);
    start(async () => {
      const expect = redo ? e.before : e.after;
      const r = await gesteSansCoupure(undoShiftsDnd({ establishmentId, put, remove, expect, redo })).finally(() => {
        busy.current = false;
      });
      toast(r);
      if (!r.ok) {
        // Un collègue est passé après : ce changement ne se défait plus, les précédents restent annulables.
        if ("conflict" in r && r.conflict) (redo ? setRedoS : setUndoS)((l) => l.filter((x) => x !== e));
        return;
      }
      if (redo) {
        setRedoS((s) => s.filter((x) => x !== e));
        setUndoS((u) => [...u, e]);
      } else {
        setUndoS((u) => u.filter((x) => x !== e));
        setRedoS((s) => [...s, e]);
      }
    });
  };
  const offer = (a: Armed) => {
    if (!a.entry || !a.message) return;
    const e = a.own ? a.own(a.entry) : a.entry;
    if (!e) return;
    setUndoS((u) => [...u.slice(-49), e]);
    setRedoS(() => []);
    toast({ ok: true, message: a.message, undo: () => apply(false) });
    if (armed.current === a) armed.current = null;
  };

  useEffect(() => {
    const next = new Map(state.map((x) => [x.id, x]));
    now.current = next;
    shown.current = screen;
    const a = armed.current;
    if (!a) return;
    const e = changeSince(a, screen, next, Date.now());
    if (e === "perime") armed.current = null;
    if (!e || e === "perime") return;
    a.entry = e;
    offer(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la nouvelle photo de la semaine déclenche la comparaison
  }, [state]);

  return {
    arm: () => {
      if (!enabled) return null;
      armed.current = {
        before: now.current,
        shown: shown.current,
        message: null,
        entry: null,
        own: null,
        until: Number.POSITIVE_INFINITY,
      };
      return armed.current;
    },
    expect: (message, own) => {
      if (!enabled) return () => {};
      const a: Armed = {
        before: now.current,
        shown: shown.current,
        message,
        entry: null,
        own,
        until: Date.now() + 15_000,
      };
      armed.current = a;
      return () => {
        if (armed.current === a) armed.current = null;
      };
    },
    settle: (a, r) => {
      if (armed.current !== a && !a.entry) return;
      // Refusé : ce que la page a changé vient d'un collègue, il n'y a rien à annuler.
      if (!r.ok) {
        if (armed.current === a) armed.current = null;
        return;
      }
      if (r.ids) {
        const mine = new Set(r.ids);
        a.own = (e) => ownPart(e, (x) => mine.has(x.id));
      }
      a.message = r.message;
      a.until = Date.now() + 5000;
      offer(a);
    },
    seen: (id) => {
      const x = now.current.get(id);
      return x ? shiftVu({ ...x, validated: !!x.validatedAt }) : "";
    },
    undo: () => apply(false),
    redo: () => apply(true),
    canUndo: undoS.length > 0,
    canRedo: redoS.length > 0,
    pending,
  };
}

/** Raccourcis de la grille (sans encadré d'aide, choix de Jonas) : Ctrl+Z, Ctrl+Y, Ctrl+C / Ctrl+V au survol, Échap. */
export function GridKeys() {
  const g = useGrid();
  const { run } = useRun();
  const ref = useRef({ g, run });
  useLayoutEffect(() => {
    ref.current = { g, run };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector("[data-create-drawer], [role='dialog']")) return;
      const { g, run } = ref.current;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z" && !e.shiftKey) {
        e.preventDefault();
        g.history.undo();
      } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        g.history.redo();
      } else if (mod && k === "c" && hover.shift && !window.getSelection()?.toString()) {
        e.preventDefault();
        g.setCopied(hover.shift);
        toast({ ok: true, message: "Shift copié : Ctrl+V sur une case, ou « Coller »." });
      } else if (mod && k === "v" && g.live.get().copied && hover.cell) {
        e.preventDefault();
        pasteShift(g, run, hover.cell);
      } else if (k === "escape" && g.live.get().copied) g.setCopied(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

/** Boutons « Annuler » et « Rétablir » de la barre du planning (Ctrl+Z et Ctrl+Y font la même chose). */
export function UndoButtons() {
  const g = useGrid();
  const { canUndo, canRedo, pending } = useContext(HistoryCtx);
  if (!g.canManage) return null;
  // Téléphone : chaque bouton n'apparaît que s'il sert, la barre tient alors sur une rangée de moins.
  const cls =
    "inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-medium text-fg shadow-xs hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <>
      <button
        type="button"
        data-undo
        disabled={!canUndo || pending}
        onClick={g.history.undo}
        title="Annuler le dernier changement (Ctrl+Z)"
        className={cn(cls, !canUndo && "max-sm:hidden")}
      >
        <Undo2 aria-hidden className="h-4 w-4" /> <span className="max-sm:sr-only">Annuler</span>
      </button>
      <button
        type="button"
        data-redo
        disabled={!canRedo || pending}
        onClick={g.history.redo}
        title="Rétablir le changement annulé (Ctrl+Y)"
        className={cn(cls, !canRedo && "max-sm:hidden")}
      >
        <Redo2 aria-hidden className="h-4 w-4" /> <span className="max-sm:sr-only">Rétablir</span>
      </button>
    </>
  );
}
