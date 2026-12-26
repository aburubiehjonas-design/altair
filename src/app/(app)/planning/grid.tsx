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
import { deLieu, deNom } from "@/lib/format/lieu";
import { sansAccent, trouve } from "@/lib/format/sans-accent";
import { HolidayHint, type LeaveRule } from "./holiday-hint";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import { Hint } from "@/components/ui/hint";
import { createPortal } from "react-dom";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, MoveRight, Plus, Redo2, Trash2, Undo2, UtensilsCrossed, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { ReplacementSuggestion } from "@/lib/team/replacement";
import { pageZoom } from "@/lib/web/page-zoom";
import {
  ABSENCE_KINDS,
  ABSENCE_PARTS,
  FREQUENT_ABSENCE_KINDS,
  SHIFT_TAGS,
  parseTypedHours,
  shiftVu,
} from "@/lib/team/planning";
import type { ShiftState } from "@/lib/services/team/planning-retablir";
import { createGridStore, type GridLive, type GridStore as Store } from "@/lib/team/grid-store";
import { type PackedShiftState, unpackShiftStates } from "@/lib/team/shift-state-pack";
import {
  dropTemplateDnd,
  moveAbsenceDnd,
  moveShiftDnd,
  quickCreateShifts,
  replacementsDnd,
  quickDeleteShift,
  quickDeleteShifts,
  quickRemoveAbsences,
  quickSaveShift,
  quickSetAbsence,
  quickValidateShift,
  quickUnvalidateShift,
  undoShiftsDnd,
  type DndResult,
} from "./actions";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { estCoupureReseau, gesteSansCoupure } from "@/lib/web/coupure-reseau";

const SHIFT_MIME = "application/x-altair-shift";
const TEMPLATE_MIME = "application/x-altair-template";
const FAVORITE_ABSENCE_MIME = "application/x-altair-favorite-absence";
const ABSENCE_MIME = "application/x-altair-absence";
/** Case de départ d'un shift ou d'une absence glissé : un dépôt sur la même case ne fait rien. */
const ORIGIN_MIME = "application/x-altair-origin";

type Template = {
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
};
type Person = { id: string; name: string; team: string };
type Day = { date: string; label: string };
type GridStore = Store<CellInfo>;
type GridCtx = {
  leaveRule: LeaveRule;
  establishmentId: string;
  canManage: boolean;
  templates: Template[];
  moreHref: (q: string) => string;
  favoriteAbsences: string[];
  employees: Person[];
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
const Ctx = createContext<GridCtx | null>(null);
const useGrid = () => useContext(Ctx)!;

/**
 * Ce qui change au fil des gestes, à part des données communes (audit 360°, C02-023) : dans le contexte, ouvrir « + » ou
 * cocher un shift redessinait toutes les cases et tous les shifts de la semaine (0,8 s sur un téléphone lent, 42 salariés).
 * Chaque case ne lit que sa part (`useLive`) et n'est redessinée que si cette part change.
 */
const useLive = <T,>(pick: (l: GridLive<CellInfo>) => T): T => {
  const { live } = useGrid();
  const get = () => pick(live.get());
  return useSyncExternalStore(live.subscribe, get, get);
};
/** État des boutons « Annuler » et « Rétablir », lu par eux seuls. */
const HistoryCtx = createContext({ canUndo: false, canRedo: false, pending: false });

/** Fournit à toutes les cases les données communes (horaires types, établissement) sans les répéter dans chaque case. */
export function PlanningGrid({
  establishmentId,
  canManage,
  templates,
  favoriteAbsences = [],
  leaveRule = null,
  baseHref,
  employees,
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
  days: Day[];
  publishLabel: string | null;
  /** État des shifts de la semaine (gestionnaires seulement), pour « Annuler », en forme compacte (shift-state-pack). */
  undoState?: PackedShiftState[];
  children: ReactNode;
}) {
  const [live] = useState(() => createGridStore<CellInfo>());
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
      days,
      publishLabel,
      openCreate: (creating) => live.set({ creating }),
      setSelecting: (on) => live.select(on),
      toggle: (id) => live.toggle(id),
      history: {
        arm: () => latest.current.arm(),
        settle: (a, r) => latest.current.settle(a, r),
        expect: (m) => latest.current.expect(m),
        undo: () => latest.current.undo(),
        redo: () => latest.current.redo(),
      },
      setCopied: (copied) => live.set({ copied }),
      setTyping: (typing) => live.set({ typing }),
      live,
    }),
    [establishmentId, canManage, templates, favoriteAbsences, leaveRule, baseHref, employees, days, publishLabel, live],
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

/** Volet « Créer un shift », ouvert par la case touchée. */
function CreateHost() {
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

/** Bouton « Sélectionner » puis barre « Supprimer N shifts » : suppression de plusieurs shifts cochés sur la grille. */
export function SelectionBar() {
  const g = useGrid();
  const selecting = useLive((l) => l.bar);
  const selected = useLive((l) => l.selected);
  const { pending, run } = useRun();
  if (!g.canManage) return null;
  if (!selecting)
    return (
      <button
        type="button"
        onClick={() => g.setSelecting(true)}
        data-select-shifts
        className="h-10 rounded-btn border border-border bg-surface px-3 text-meta font-medium text-fg shadow-xs hover:bg-surface-2"
      >
        Sélectionner
      </button>
    );
  const n = selected.size;
  return (
    <div
      className="flex items-center gap-2 rounded-btn border border-accent/40 bg-accent-soft px-2 py-1 text-meta"
      data-selection-bar
    >
      <span className="font-medium text-accent">
        {n} shift{n > 1 ? "s" : ""} coché{n > 1 ? "s" : ""}
      </span>
      <button
        type="button"
        disabled={!n || pending}
        className={cn(btn, "bg-danger text-white hover:opacity-90")}
        onClick={() => {
          void askConfirm(
            `Supprimer ${n} shift${n > 1 ? "s" : ""} ? Les shifts déjà validés sont supprimés aussi (trace au journal).`,
          ).then((ok) => {
            if (ok)
              run(quickDeleteShifts([...selected]), (r) => {
                if (r.ok) g.setSelecting(false);
              });
          });
        }}
      >
        Supprimer
      </button>
      <button type="button" onClick={() => g.setSelecting(false)} className={btnGhost}>
        Annuler
      </button>
    </div>
  );
}

/* ───────── Petit message de retour (en bas à droite, s'efface seul) ───────── */

type ToastMsg = DndResult & { undo?: () => void };
const toastListeners = new Set<(r: ToastMsg) => void>();
function toast(r: ToastMsg) {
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
        "fixed bottom-5 left-1/2 z-50 flex max-w-md -translate-x-1/2 items-center gap-3 rounded-xl border bg-surface px-4 py-2.5 text-meta font-medium shadow-pop",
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

function useRun() {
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
      const drop = h?.expect(message);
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

/* ───────── Fenêtre flottante ancrée sur l'élément cliqué ───────── */

function Popover({
  anchor,
  onClose,
  children,
  label,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect(),
        el = ref.current;
      const w = el?.offsetWidth ?? 300,
        h = el?.offsetHeight ?? 260;
      // Calcul à l'échelle de l'écran, puis retour en pixels CSS (zoom de l'application sur ordinateur).
      const z = pageZoom(el),
        vw = w * z,
        vh = h * z;
      let left = r.left,
        top = r.bottom + 6;
      if (left + vw > window.innerWidth - 8) left = Math.max(8, r.right - vw);
      if (top + vh > window.innerHeight - 8) top = Math.max(8, r.top - vh - 6);
      setPos({ top: top / z, left: left / z });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    ref.current?.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-planning-popover
      className="fixed z-50 w-[300px] rounded-tile border border-border bg-surface p-3 text-meta text-fg shadow-pop"
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
    >
      <DialogKeyboard escape={false} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-semibold">{label}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>,
    document.body,
  );
}

/** Jour de Paris (AAAA-MM-JJ), côté navigateur : le serveur refait le contrôle. */
const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const field =
  "h-8 w-full rounded-lg border border-border bg-surface px-2 text-meta text-fg focus:border-accent focus:outline-none";
const small = "mb-0.5 block text-xs font-medium text-muted";
const btn = "h-8 rounded-lg px-3 text-xs font-semibold disabled:opacity-50";
const btnPrimary = cn(btn, "bg-accent text-white hover:bg-accent-strong");
const btnGhost = cn(btn, "border border-border bg-surface text-fg hover:bg-surface-2");

/** Horaires du shift (début, fin, pause, étiquette) : formulaire commun à l'ajout et à la modification. */
function ShiftFields({
  v,
  set,
  idp,
}: {
  v: { startTime: string; endTime: string; breakMinutes: string; tag: string };
  set: (k: "startTime" | "endTime" | "breakMinutes" | "tag", x: string) => void;
  idp: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <label htmlFor={`${idp}-s`} className={small}>
          Début
        </label>
        <input
          id={`${idp}-s`}
          type="time"
          value={v.startTime}
          onChange={(e) => set("startTime", e.target.value)}
          className={field}
          required
        />
      </div>
      <div>
        <label htmlFor={`${idp}-e`} className={small}>
          Fin
        </label>
        <input
          id={`${idp}-e`}
          type="time"
          value={v.endTime}
          onChange={(e) => set("endTime", e.target.value)}
          className={field}
          required
        />
      </div>
      <div>
        <label htmlFor={`${idp}-b`} className={cn(small, "inline-flex items-center gap-1")}>
          Pause (min) <Hint rule="pause" />
        </label>
        <input
          id={`${idp}-b`}
          inputMode="numeric"
          value={v.breakMinutes}
          onChange={(e) => set("breakMinutes", e.target.value)}
          className={field}
          placeholder="0"
        />
      </div>
      <div>
        <label htmlFor={`${idp}-t`} className={small}>
          Nom du shift
        </label>
        <input
          id={`${idp}-t`}
          list="pl-tags"
          value={v.tag}
          onChange={(e) => set("tag", e.target.value)}
          className={field}
          placeholder="Matin, Fermeture…"
        />
        <datalist id="pl-tags">
          {SHIFT_TAGS.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
    </div>
  );
}

/* ───────── Case du planning ───────── */

export type CellInfo = {
  employeeId: string | null;
  employeeName: string | null;
  team: string;
  date: string;
  dateLabel: string;
  hasAbsence: boolean;
};

/**
 * Case (un salarié ou « non assignés » d'une équipe, un jour) : reçoit shifts, horaires types et absences glissés ;
 * un clic sur le fond ou sur « + » ouvre l'ajout rapide.
 */
export function GridCell({
  cell,
  disabled,
  className,
  children,
  compact = false,
}: {
  cell: CellInfo;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  compact?: boolean;
}) {
  const g = useGrid();
  // Survol pendant un glisser : « drop » = simple dépôt (horaire type, absence favorite) ;
  // « move » / « copy » = case coupée en deux (gauche Déplacer, droite Dupliquer) pour un shift ou une absence.
  const [over, setOver] = useState<null | "drop" | "move" | "copy">(null);
  const { pending, run } = useRun();
  const key = cellKey(cell);
  const accepts = (t: DataTransfer) =>
    t.types.includes(SHIFT_MIME) ||
    t.types.includes(TEMPLATE_MIME) ||
    (cell.employeeId !== null && (t.types.includes(ABSENCE_MIME) || t.types.includes(FAVORITE_ABSENCE_MIME)));
  const typing = useLive((l) => l.typing === key);
  const canPaste = useLive((l) => l.copied !== null);
  const canEdit = g.canManage && !disabled;
  // « Sélectionner » ne redessine aucune case : les « + » sont cachés par grille.css, les gestes lisent l'état au moment venu.
  const editing = () => canEdit && !g.live.get().bar;
  return (
    <td
      onMouseEnter={() => editing() && (hover.cell = cell)}
      onMouseLeave={() => hover.cell === cell && (hover.cell = null)}
      onDoubleClick={(e) => {
        // Fond de la case ou son « + » : pas un shift, une absence ni un champ déjà ouvert.
        const t = e.target as HTMLElement;
        if (editing() && !t.closest("[data-shift-id], [data-absence], [data-type-hours], a, input, [data-paste]")) {
          g.openCreate(null);
          g.setTyping(key);
        }
      }}
      className={cn(
        "group/cell relative align-top",
        className,
        over === "drop" && "outline-2 -outline-offset-2 outline-dashed outline-accent",
        (over === "move" || over === "copy") && "isolate",
        pending && "opacity-60",
      )}
      data-drop={key}
      onClick={(e) => {
        if (editing() && (e.target === e.currentTarget || (e.target as HTMLElement).dataset.cellBg !== undefined))
          g.openCreate(cell);
      }}
      onDragOver={(e) => {
        if (!editing() || !accepts(e.dataTransfer)) return;
        const t = e.dataTransfer.types;
        if (t.includes(TEMPLATE_MIME) || t.includes(FAVORITE_ABSENCE_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (over !== "drop") setOver("drop");
          return;
        }
        // Sa propre case : rien à faire (le dépôt y est ignoré).
        if (dragOrigin === key) {
          if (over) setOver(null);
          return;
        }
        e.preventDefault();
        const half = dropHalf(e);
        e.dataTransfer.dropEffect = half === "copy" ? "copy" : "move";
        if (over !== half) setOver(half);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
      }}
      onDrop={(e) => {
        setOver(null);
        if (!editing()) return;
        const shiftId = e.dataTransfer.getData(SHIFT_MIME),
          templateId = e.dataTransfer.getData(TEMPLATE_MIME),
          abs = e.dataTransfer.getData(ABSENCE_MIME);
        if (templateId) {
          e.preventDefault();
          run(dropTemplateDnd({ templateId, employeeId: cell.employeeId, team: cell.team, date: cell.date }));
          return;
        }
        const favorite = e.dataTransfer.getData(FAVORITE_ABSENCE_MIME);
        if (favorite && cell.employeeId) {
          e.preventDefault();
          run(quickSetAbsence({ employeeId: cell.employeeId, date: cell.date, kind: favorite }));
          return;
        }
        if (!shiftId && !(abs && cell.employeeId)) return;
        e.preventDefault();
        if (e.dataTransfer.getData(ORIGIN_MIME) === key) return;
        // Moitié gauche : déplacer ; moitié droite : dupliquer (Alt ou Ctrl enfoncé : dupliquer partout). Plus de pop-up.
        const copy = dropHalf(e) === "copy";
        if (shiftId)
          run(moveShiftDnd({ id: shiftId, employeeId: cell.employeeId, team: cell.team, date: cell.date, copy }));
        else {
          const a = JSON.parse(abs) as { ids: string[]; date: string };
          const dayOffset = Math.round((Date.parse(cell.date) - Date.parse(a.date)) / 86_400_000);
          run(moveAbsenceDnd({ ids: a.ids, employeeId: cell.employeeId!, dayOffset, copy }));
        }
      }}
    >
      {(over === "move" || over === "copy") && <DropHalves active={over} />}
      {canEdit && typing && <TypeHours cell={cell} onDone={() => g.setTyping(null)} />}
      <div data-cell-bg className={cn("flex flex-col gap-1", compact ? "min-h-[22px]" : "min-h-[52px]")}>
        {children}
        {canEdit && (
          <button
            type="button"
            onClick={() => g.openCreate(cell)}
            aria-label={
              cell.employeeName
                ? `Ajouter un shift pour ${cell.employeeName} le ${cell.dateLabel}`
                : `Ajouter un shift à pourvoir en ${cell.team} le ${cell.dateLabel}`
            }
            className="pl-add"
          />
        )}
        {canEdit && canPaste && (
          <button
            type="button"
            data-paste
            disabled={pending}
            onClick={() => pasteShift(g, run, cell)}
            className="hidden self-start rounded-md border border-accent/40 bg-surface px-1.5 text-xs font-medium text-accent group-hover/cell:inline-flex"
          >
            Coller
          </button>
        )}
      </div>
    </td>
  );
}

/** Case d'origine du glisser en cours (même page) : on n'y affiche pas les deux moitiés. */
let dragOrigin: string | null = null;
function setDragOrigin(k: string | null) {
  dragOrigin = k;
}
if (typeof window !== "undefined")
  for (const t of ["dragend", "drop"]) window.addEventListener(t, () => setDragOrigin(null), true);

/** Moitié de la case visée : gauche = déplacer, droite = dupliquer ; Alt / Ctrl / Cmd = dupliquer partout. */
function dropHalf(e: {
  clientX: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  currentTarget: Element;
}): "move" | "copy" {
  if (e.altKey || e.ctrlKey || e.metaKey) return "copy";
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX >= r.left + r.width / 2 ? "copy" : "move";
}

/** Case coupée en deux pendant le glisser : la moitié visée est colorée et porte son action. */
function DropHalves({ active }: { active: "move" | "copy" }) {
  const half = (kind: "move" | "copy") => {
    const on = active === kind;
    const Icon = kind === "move" ? MoveRight : Copy;
    return (
      <div
        data-drop-half={kind}
        data-active={on || undefined}
        className={cn(
          "flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border-2 px-0.5 text-center text-xs font-semibold leading-tight shadow-xs transition-colors",
          on ? "border-accent bg-accent text-white" : "border-dashed border-border bg-surface text-muted",
        )}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className="max-w-full break-words">{kind === "move" ? "Déplacer" : "Dupliquer"}</span>
      </div>
    );
  };
  return (
    <div
      data-drop-halves
      aria-hidden
      className="pointer-events-none absolute inset-0 z-30 grid grid-cols-2 gap-1 bg-surface/95 p-1"
    >
      {half("move")}
      {half("copy")}
    </div>
  );
}

/* ───────── Volet « Créer un shift / Créer une absence » (bouton + d'une case) ───────── */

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
      <aside
        role="dialog"
        aria-label={tab === "shift" ? "Créer un shift" : "Créer une absence"}
        className="absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-border bg-surface shadow-pop"
      >
        <DialogKeyboard escape={false} />
        <header className="flex items-start justify-between gap-3 px-5 pt-5">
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
        </header>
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
      </aside>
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

const lbl = "mb-1 flex items-center gap-1.5 text-meta font-medium text-fg";
const count = (n: number) => (
  <span className="rounded-full bg-surface-2 px-1.5 text-xs font-semibold text-muted">{n}</span>
);
const longDate = (iso: string, year = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

/** Liste déroulante à cases à cocher (collaborateurs, jours), avec recherche si la liste est longue. */
function MultiPick({
  id,
  options,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  options: { value: string; label: string; hint?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, []);
  const shown = options.filter((o) => !q || trouve(o.label, q));
  const sel = options.filter((o) => value.includes(o.value));
  return (
    <div ref={ref} className="relative">
      <button
        id={id}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cn(field, "flex h-auto min-h-9 flex-wrap items-center gap-1 py-1 text-left")}
      >
        {sel.length ? (
          sel.map((o) => (
            <span key={o.value} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-xs">
              {o.label}
            </span>
          ))
        ) : (
          <span className="text-muted">{placeholder}</span>
        )}
      </button>
      {open && (
        <div className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-btn border border-border bg-surface p-1 shadow-pop">
          {options.length > 8 && (
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Rechercher"
              aria-label="Rechercher"
              className={cn(field, "mb-1")}
            />
          )}
          {shown.map((o) => (
            <label
              key={o.value}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-meta hover:bg-surface-2"
            >
              <input
                type="checkbox"
                checked={value.includes(o.value)}
                onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}
              />
              <span className="flex-1">{o.label}</span>
              {o.hint && <span className="text-xs text-muted">{o.hint}</span>}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function NewShiftForm({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [who, setWho] = useState<string[]>(cell.employeeId ? [cell.employeeId] : []);
  const [dates, setDates] = useState<string[]>([cell.date]);
  const [tpl, setTpl] = useState("");
  const [tag, setTag] = useState("");
  const [startTime, setStart] = useState("");
  const [endTime, setEnd] = useState("");
  // v0.273 : coupure (second service du même jour), remplie par l'horaire type ou à la main.
  const [split, setSplit] = useState<{ start: string; end: string } | null>(null);
  const [breaks, setBreaks] = useState<{ minutes: string; paid: boolean }[]>([]);
  const [meals, setMeals] = useState(0);
  const [note, setNote] = useState("");
  const tpls = g.templates.filter((t) => !t.team || t.team === cell.team);
  const pick = (id: string) => {
    setTpl(id);
    const t = tpls.find((x) => x.id === id);
    if (!t) return;
    setTag(t.name);
    setStart(t.startTime);
    setEnd(t.endTime);
    setSplit(t.resumeStart && t.resumeEnd ? { start: t.resumeStart, end: t.resumeEnd } : null);
    setBreaks(t.breakMinutes ? [{ minutes: String(t.breakMinutes), paid: false }] : []);
    setMeals(t.meals ?? 0);
  };
  const people = g.employees.map((e) => ({ value: e.id, label: e.name, hint: e.team }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(
      quickCreateShifts({
        establishmentId: g.establishmentId,
        employeeIds: who,
        team: cell.team,
        dates,
        startTime,
        endTime,
        resumeStart: split?.start ?? "",
        resumeEnd: split?.end ?? "",
        breaks,
        meals: String(meals),
        tag,
        note,
      }),
      (r) => {
        if (r.ok) onDone();
      },
    );
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" data-new-shift>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div>
          <label htmlFor="ns-who" className={lbl}>
            Collaborateur {count(who.length)}
          </label>
          <MultiPick
            id="ns-who"
            options={people}
            value={who}
            onChange={setWho}
            placeholder={`Non assigné (${cell.team})`}
          />
        </div>
        <div>
          <label htmlFor="ns-days" className={lbl}>
            Mêmes horaires sur d’autres jours {count(dates.length)}
          </label>
          <MultiPick
            id="ns-days"
            options={g.days.map((d) => ({ value: d.date, label: longDate(d.date) }))}
            value={dates}
            onChange={(v) => setDates([...v].sort())}
            placeholder="Choisir les jours"
          />
        </div>
        <div className="space-y-4 rounded-tile border border-border p-4">
          <div>
            <label htmlFor="ns-tpl" className={lbl}>
              Étiquette
            </label>
            <select id="ns-tpl" value={tpl} onChange={(e) => pick(e.target.value)} className={cn(field, "h-9")}>
              <option value="">{tpls.length ? "Horaire type (facultatif)" : "Aucun horaire type"}</option>
              {tpls.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.startTime.replace(":", "h")}–{t.endTime.replace(":", "h")}
                  {t.resumeStart && t.resumeEnd
                    ? ` / ${t.resumeStart.replace(":", "h")}–${t.resumeEnd.replace(":", "h")}`
                    : ""}
                </option>
              ))}
            </select>
            <input
              aria-label="Nom du shift"
              list="pl-tags"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Nom : Matin, Fermeture…"
              className={cn(field, "mt-2 h-9")}
            />
            <datalist id="pl-tags">
              {SHIFT_TAGS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <LienIci href="/planning/modeles" className="mt-1 inline-block text-xs text-accent hover:underline">
              Personnaliser les horaires types
            </LienIci>
          </div>
          <div>
            <p className={lbl}>Horaires</p>
            <div className="flex items-center gap-2">
              <label htmlFor="ns-start" className="text-meta text-muted">
                de
              </label>
              <input
                id="ns-start"
                type="time"
                required
                value={startTime}
                onChange={(e) => setStart(e.target.value)}
                className={cn(field, "h-9 w-28")}
              />
              <label htmlFor="ns-end" className="text-meta text-muted">
                à
              </label>
              <input
                id="ns-end"
                type="time"
                required
                value={endTime}
                onChange={(e) => setEnd(e.target.value)}
                className={cn(field, "h-9 w-28")}
              />
            </div>
            {split ? (
              <div className="mt-2 flex items-center gap-2" data-new-shift-coupure>
                <label htmlFor="ns-rstart" className="text-meta text-muted">
                  reprise
                </label>
                <input
                  id="ns-rstart"
                  type="time"
                  required
                  value={split.start}
                  onChange={(e) => setSplit((x) => ({ start: e.target.value, end: x?.end ?? "" }))}
                  className={cn(field, "h-9 w-28")}
                />
                <label htmlFor="ns-rend" className="text-meta text-muted">
                  à
                </label>
                <input
                  id="ns-rend"
                  type="time"
                  required
                  value={split.end}
                  onChange={(e) => setSplit((x) => ({ start: x?.start ?? "", end: e.target.value }))}
                  className={cn(field, "h-9 w-28")}
                />
                <button
                  type="button"
                  aria-label="Retirer la coupure"
                  onClick={() => setSplit(null)}
                  className="rounded p-1 text-danger hover:bg-danger/10"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSplit({ start: "", end: "" })}
                className="mt-2 flex items-center gap-1.5 text-meta font-medium text-fg hover:text-accent"
              >
                <Plus className="h-4 w-4" />
                Ajouter une coupure
              </button>
            )}
          </div>
          <div>
            <p className={lbl}>Pause(s)</p>
            {breaks.map((b, i) => (
              <div key={i} className="mb-2 flex items-center gap-2">
                <input
                  aria-label={`Durée de la pause ${i + 1} (minutes)`}
                  inputMode="numeric"
                  value={b.minutes}
                  onChange={(e) => setBreaks((x) => x.map((y, j) => (j === i ? { ...y, minutes: e.target.value } : y)))}
                  className={cn(field, "h-9 w-20")}
                  placeholder="30"
                />
                <span className="text-xs text-muted">min</span>
                <select
                  aria-label={`Type de la pause ${i + 1}`}
                  value={b.paid ? "1" : "0"}
                  onChange={(e) =>
                    setBreaks((x) => x.map((y, j) => (j === i ? { ...y, paid: e.target.value === "1" } : y)))
                  }
                  className={cn(field, "h-9 flex-1")}
                >
                  <option value="0">Non rémunérée</option>
                  <option value="1">Rémunérée</option>
                </select>
                <button
                  type="button"
                  aria-label={`Retirer la pause ${i + 1}`}
                  onClick={() => setBreaks((x) => x.filter((_, j) => j !== i))}
                  className="rounded p-1 text-danger hover:bg-danger/10"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setBreaks((x) => [...x, { minutes: "30", paid: false }])}
              className="flex items-center gap-1.5 text-meta font-medium text-fg hover:text-accent"
            >
              <Plus className="h-4 w-4" />
              Ajouter une pause
            </button>
          </div>
          <div data-new-shift-meal>
            <label className="flex cursor-pointer items-center gap-2 text-meta font-medium text-fg">
              <input
                type="checkbox"
                checked={meals > 0}
                onChange={(e) => setMeals(e.target.checked ? 1 : 0)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Repas sur place compris
            </label>
            <p className="ml-6 text-xs text-muted">
              Avantage en nature, repris dans l&apos;export du mois pour le comptable.
            </p>
            {meals > 0 && (
              <div className="ml-6 mt-1 flex items-center gap-2 text-xs">
                <span className="text-muted">Nombre de repas</span>
                <button
                  type="button"
                  aria-label="Un repas de moins"
                  disabled={meals <= 1}
                  onClick={() => setMeals((m) => Math.max(1, m - 1))}
                  className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
                >
                  −
                </button>
                <span className="num w-4 text-center font-semibold">{meals}</span>
                <button
                  type="button"
                  aria-label="Un repas de plus"
                  disabled={meals >= 3}
                  onClick={() => setMeals((m) => Math.min(3, m + 1))}
                  className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
                >
                  +
                </button>
              </div>
            )}
          </div>
          <div>
            <label htmlFor="ns-note" className={lbl}>
              Notes
            </label>
            <textarea
              id="ns-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={250}
              rows={3}
              placeholder="Notes"
              className={cn(field, "h-auto py-2")}
            />
          </div>
        </div>
      </div>
      <footer className="flex items-center gap-3 border-t border-border px-5 py-3">
        <button type="button" onClick={onDone} className={cn(btnGhost, "h-10 flex-1 border-0")}>
          Annuler
        </button>
        <button type="submit" disabled={pending || !dates.length} className={cn(btnPrimary, "h-10 flex-1")}>
          {pending ? "Ajout…" : "Ajouter"}
        </button>
      </footer>
    </form>
  );
}

function NewAbsenceForm({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState(
    cell.employeeId ?? g.employees.find((e) => e.team === cell.team)?.id ?? g.employees[0]?.id ?? "",
  );
  const [until, setUntil] = useState(cell.date);
  const [part, setPart] = useState("journee");
  const [note, setNote] = useState("");
  const match = (k: { label: string }) => !q || trouve(k.label, q);
  const frequent = FREQUENT_ABSENCE_KINDS.map((c) => ABSENCE_KINDS.find((k) => k.code === c)!).filter(match);
  const others = [...ABSENCE_KINDS]
    .filter((k) => !(FREQUENT_ABSENCE_KINDS as readonly string[]).includes(k.code))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"))
    .filter(match);
  const label = ABSENCE_KINDS.find((k) => k.code === kind)?.label;
  const choose = (c: string) => {
    setKind(c);
    setOpen(false);
    setQ("");
  };
  const item = (k: { code: string; label: string }) => (
    <li key={k.code}>
      <button
        type="button"
        onClick={() => choose(k.code)}
        className={cn(
          "w-full rounded-md px-3 py-2 text-left text-meta hover:bg-surface-2",
          kind === k.code && "bg-accent-soft text-accent",
        )}
      >
        {k.label}
      </button>
    </li>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (kind && who)
          run(quickSetAbsence({ employeeId: who, date: cell.date, until, kind, part, note }), (r) => {
            if (r.ok) onDone();
          });
      }}
      className="flex min-h-0 flex-1 flex-col"
      data-new-absence
    >
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span id="na-kind-l" className="text-meta font-medium text-fg">
              Type d&apos;absence
            </span>
            <span className="text-meta text-muted">{longDate(cell.date, true)}</span>
          </div>
          <button
            type="button"
            aria-labelledby="na-kind-l"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={cn(field, "h-9 text-left", !label && "text-muted")}
            data-absence-kind
          >
            {label ?? "Sélectionnez un type d'absence"}
          </button>
          {open && (
            <div className="mt-1 rounded-xl border border-border bg-surface p-2 shadow-pop">
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Rechercher"
                aria-label="Rechercher un type d'absence"
                className={cn(field, "mb-2 h-9")}
              />
              <div className="max-h-72 overflow-y-auto">
                {frequent.length > 0 && (
                  <>
                    <p className="px-3 py-1 text-xs text-muted">Absences les plus utilisées</p>
                    <ul>{frequent.map(item)}</ul>
                  </>
                )}
                {others.length > 0 && (
                  <>
                    <p className="mt-1 px-3 py-1 text-xs text-muted">Toutes les absences</p>
                    <ul>{others.map(item)}</ul>
                  </>
                )}
                {!frequent.length && !others.length && (
                  <p className="px-3 py-2 text-meta text-muted">Aucun type trouvé.</p>
                )}
              </div>
            </div>
          )}
        </div>
        <div>
          <label htmlFor="na-who" className={lbl}>
            Collaborateur
          </label>
          <select id="na-who" value={who} onChange={(e) => setWho(e.target.value)} className={cn(field, "h-9")}>
            {g.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="na-until" className={lbl}>
              Jusqu&apos;au (inclus)
            </label>
            <input
              id="na-until"
              type="date"
              min={cell.date}
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              className={cn(field, "h-9")}
            />
          </div>
          <div>
            <label htmlFor="na-part" className={lbl}>
              Durée
            </label>
            <select id="na-part" value={part} onChange={(e) => setPart(e.target.value)} className={cn(field, "h-9")}>
              {ABSENCE_PARTS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <HolidayHint kind={kind} part={part} from={cell.date} until={until} rule={g.leaveRule} />
        <div>
          <label htmlFor="na-note" className={lbl}>
            Notes
          </label>
          <textarea
            id="na-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={250}
            rows={4}
            placeholder="Notes"
            className={cn(field, "h-auto py-2")}
          />
        </div>
      </div>
      <footer className="border-t border-border px-5 py-3">
        <button type="submit" disabled={pending || !kind || !who} className={cn(btnPrimary, "h-10 w-full")}>
          {pending ? "Ajout…" : "Ajouter"}
        </button>
      </footer>
    </form>
  );
}

/* ───────── Shift ───────── */

export type ShiftView = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  employeeId: string | null;
  team: string;
  validated: boolean;
  title: string;
  meals?: number;
};

export function ShiftCard({
  shift,
  className,
  children,
}: {
  shift: ShiftView;
  className?: string;
  children: ReactNode;
}) {
  const g = useGrid();
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const selecting = useLive((l) => l.selecting);
  const checked = useLive((l) => l.selected.has(shift.id));
  const copied = useLive((l) => l.copied === shift.id);
  const draggable = g.canManage && !selecting;
  const edge = useEdgeResize(shift);
  // La carte reste la même en passant en sélection : seule la case à cocher s'ajoute (avant, tous les shifts étaient refaits).
  const picking = selecting && g.canManage;
  const opens = g.canManage && !picking;
  return (
    <>
      <div
        role={opens ? "button" : undefined}
        tabIndex={opens ? 0 : undefined}
        draggable={draggable && !edge.active}
        data-shift-id={shift.id}
        data-copied={copied || undefined}
        title={shift.title}
        onMouseEnter={() => !picking && (hover.shift = shift.id)}
        onMouseLeave={() => hover.shift === shift.id && (hover.shift = null)}
        onClick={(e) => {
          if (picking) {
            if (!(e.target instanceof HTMLInputElement)) g.toggle(shift.id);
            return;
          }
          if (edge.consumeClick()) return;
          if (g.canManage) setOpen(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (opens && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(e.currentTarget);
          }
        }}
        onDragStart={(e) => {
          if (edge.active) {
            e.preventDefault();
            return;
          }
          e.dataTransfer.setData(SHIFT_MIME, shift.id);
          e.dataTransfer.setData(ORIGIN_MIME, `${shift.employeeId ?? `equipe:${shift.team}`}|${shift.date}`);
          setDragOrigin(`${shift.employeeId ?? `equipe:${shift.team}`}|${shift.date}`);
          e.dataTransfer.setData("text/plain", shift.id);
          e.dataTransfer.effectAllowed = "copyMove";
        }}
        className={cn(
          className,
          "relative",
          draggable && "pl-drag",
          opens && "pl-hover",
          picking && "pl-pick",
          picking && checked && "ring-2 ring-danger",
          copied && !picking && "outline-2 outline-offset-2 outline-dashed outline-accent",
          edge.preview && "ring-2 ring-accent",
          edge.pending && "opacity-60",
        )}
      >
        {picking && (
          <input
            type="checkbox"
            checked={checked}
            onChange={() => g.toggle(shift.id)}
            aria-label={`Cocher le shift ${shift.title}`}
            className="absolute left-1.5 top-1.5 h-3.5 w-3.5"
          />
        )}
        {children}
        {draggable && (
          <>
            <span
              aria-hidden
              data-shift-edge="start"
              title="Glisser pour changer le début"
              {...edge.handle("start")}
              className="pl-edge pl-edge-s"
            />
            <span
              aria-hidden
              data-shift-edge="end"
              title="Glisser pour changer la fin"
              {...edge.handle("end")}
              className="pl-edge pl-edge-e"
            />
          </>
        )}
        {edge.preview && (
          <span
            role="status"
            data-shift-resize-preview
            className="num pointer-events-none absolute -top-7 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-0.5 text-xs font-semibold text-bg shadow-pop"
          >
            {hmLabel(edge.preview.startTime)} - {hmLabel(edge.preview.endTime)} ·{" "}
            {durLabel(edge.preview.minutes - shift.breakMinutes)}
          </span>
        )}
      </div>
      {open && <ShiftPopover shift={shift} anchor={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHHMM = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
};
const hmLabel = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;
const durLabel = (m: number) => `${Math.floor(Math.max(0, m) / 60)}h${pad2(Math.max(0, m) % 60)}`;
/** Pixels de souris pour un pas de 15 minutes quand on étire un shift sur la grille de la semaine. */
const PX_PER_STEP = 10;

/**
 * Étirer un shift par ses bords sur la grille de la semaine (v0.285) : bord gauche = début, bord droit = fin,
 * par pas de 15 minutes, horaires affichés pendant le geste, enregistrés au lâcher (mêmes contrôles serveur qu'un déplacement).
 */
function useEdgeResize(shift: ShiftView) {
  const { pending, run } = useRun();
  const [preview, setPreview] = useState<{ startTime: string; endTime: string; minutes: number } | null>(null);
  const drag = useRef<{ x: number; side: "start" | "end"; s: number; e: number; moved: boolean } | null>(null);
  const [active, setActive] = useState(false);
  const swallow = useRef(false);
  const compute = (d: NonNullable<typeof drag.current>, clientX: number) => {
    const steps = Math.round((clientX - d.x) / pageZoom() / PX_PER_STEP),
      delta = steps * 15;
    let s = d.s,
      e = d.e;
    if (d.side === "start") s = Math.max(Math.min(d.s + delta, d.e - 15), d.e - 1440 + 15, 0);
    else e = Math.min(Math.max(d.e + delta, d.s + 15), d.s + 1440 - 15);
    return { s, e };
  };
  const handle = (side: "start" | "end") => ({
    onMouseDown: (ev: React.MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
    },
    onClick: (ev: React.MouseEvent) => {
      ev.stopPropagation();
    },
    onPointerDown: (ev: React.PointerEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
      (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
      const s = toMin(shift.startTime);
      let e = toMin(shift.endTime);
      if (e <= s) e += 1440;
      drag.current = { x: ev.clientX, side, s, e, moved: false };
      setActive(true);
    },
    onPointerMove: (ev: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const r = compute(d, ev.clientX);
      if (r.s !== d.s || r.e !== d.e) d.moved = true;
      if (d.moved) setPreview({ startTime: toHHMM(r.s), endTime: toHHMM(r.e), minutes: r.e - r.s });
    },
    onPointerUp: (ev: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      setActive(false);
      if (!d) return;
      ev.stopPropagation();
      swallow.current = true;
      window.setTimeout(() => {
        swallow.current = false;
      }, 0);
      const r = compute(d, ev.clientX);
      if (r.s === d.s && r.e === d.e) {
        setPreview(null);
        return;
      }
      run(moveShiftDnd({ id: shift.id, startTime: toHHMM(r.s), endTime: toHHMM(r.e) }), () => setPreview(null));
    },
    onPointerCancel: () => {
      drag.current = null;
      setActive(false);
      setPreview(null);
    },
  });
  return {
    handle,
    preview,
    active,
    pending,
    consumeClick: () => {
      const v = swallow.current;
      swallow.current = false;
      return v;
    },
  };
}

function ShiftPopover({ shift, anchor, onClose }: { shift: ShiftView; anchor: HTMLElement; onClose: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [v, setV] = useState({
    startTime: shift.startTime,
    endTime: shift.endTime,
    breakMinutes: String(shift.breakMinutes || ""),
    tag: shift.tag ?? "",
  });
  const [meals, setMeals] = useState(shift.meals ?? 0);
  // Figé à l'ouverture, comme la saisie : la grille peut se mettre à jour derrière la fenêtre sans que la personne le voie.
  const [vu, setVu] = useState(() =>
    shiftVu({
      employeeId: shift.employeeId,
      date: shift.date,
      startTime: shift.startTime,
      endTime: shift.endTime,
      breakMinutes: shift.breakMinutes,
      tag: shift.tag,
      meals: shift.meals ?? 0,
    }),
  );
  const done = (r: DndResult) => {
    if (r.ok) onClose();
    else if (r.vu) setVu(r.vu);
  };
  // v0.422 : valider sans passer par « Plus d'options » (shift affecté, jour arrivé, pas encore validé).
  const canValidate = !shift.validated && !!shift.employeeId && shift.date <= todayParis();
  const changed =
    v.startTime !== shift.startTime ||
    v.endTime !== shift.endTime ||
    v.breakMinutes !== String(shift.breakMinutes || "") ||
    v.tag !== (shift.tag ?? "") ||
    meals !== (shift.meals ?? 0);
  return (
    <Popover anchor={anchor} onClose={onClose} label={shift.tag ? `Shift ${shift.tag}` : "Shift"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(
            quickSaveShift({
              id: shift.id,
              establishmentId: g.establishmentId,
              employeeId: shift.employeeId,
              team: shift.team,
              date: shift.date,
              ...v,
              meals: String(meals),
              vu,
            }),
            done,
          );
        }}
        className="space-y-2"
        data-shift-popover
      >
        <ShiftFields v={v} set={(k, x) => setV((o) => ({ ...o, [k]: x }))} idp={`sp-${shift.id.slice(0, 8)}`} />
        {/* v0.268 : repas pris sur place (avantage en nature), affiché 🍽️ sur le shift et compté dans l'export du mois. */}
        <div className="flex flex-wrap items-center gap-2 text-xs" data-shift-meals>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-fg">
            <input
              type="checkbox"
              checked={meals > 0}
              onChange={(e) => setMeals(e.target.checked ? 1 : 0)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <UtensilsCrossed aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Repas sur place compris
          </label>
          {meals > 0 && (
            <>
              <button
                type="button"
                aria-label="Un repas de moins"
                disabled={meals <= 1}
                onClick={() => setMeals((m) => Math.max(1, m - 1))}
                className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
              >
                −
              </button>
              <span className="num w-4 text-center font-semibold">{meals}</span>
              <button
                type="button"
                aria-label="Un repas de plus"
                disabled={meals >= 3}
                onClick={() => setMeals((m) => Math.min(3, m + 1))}
                className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
              >
                +
              </button>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" disabled={pending} className={btnPrimary}>
            Enregistrer
          </button>
          {canValidate && (
            <button
              type="button"
              disabled={pending}
              data-quick-validate
              title="Valide le shift tel qu'il est (heures réelles = ces horaires), comme dans « Plus d'options »"
              onClick={() =>
                run(
                  quickValidateShift({
                    id: shift.id,
                    establishmentId: g.establishmentId,
                    employeeId: shift.employeeId,
                    team: shift.team,
                    date: shift.date,
                    ...v,
                    meals: String(meals),
                    vu,
                    changed,
                  }),
                  done,
                )
              }
              className={cn(btn, "bg-success text-white hover:opacity-90")}
            >
              <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Valider le shift
            </button>
          )}
          {shift.validated && (
            <button
              type="button"
              disabled={pending}
              data-quick-unvalidate
              title="Annule la validation : les heures pointées sont reprises (noté au journal)"
              onClick={() => run(quickUnvalidateShift(shift.id), done)}
              className={btnGhost}
            >
              <Undo2 aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Dévalider
            </button>
          )}
          <button
            type="button"
            data-quick-copy
            title="Copier ce shift, puis Ctrl+V (ou « Coller ») sur une autre case"
            onClick={() => {
              g.setCopied(shift.id);
              toast({ ok: true, message: "Shift copié : « Coller » sur une case, ou Ctrl+V au survol." });
              onClose();
            }}
            className={btnGhost}
          >
            <Copy aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Copier
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(quickDeleteShift(shift.id), done)}
            className={cn(btnGhost, "text-danger")}
          >
            Supprimer
          </button>
          <Link
            href={g.moreHref(`shift=${shift.id}`)}
            scroll={false}
            onClick={onClose}
            className="ml-auto text-xs text-accent hover:underline"
          >
            Plus d&apos;options
          </Link>
        </div>
        {shift.validated && (
          <p className="text-xs text-muted" data-shift-validated>
            Shift validé : les nouveaux horaires remplacent ses heures réelles (paie). « Dévalider » reprend les heures
            pointées. Chaque changement est noté au journal.
          </p>
        )}
        <p className="text-xs text-muted">Pour changer de jour ou de salarié : glissez le shift sur la grille.</p>
      </form>
      {!shift.validated && <ReplacementPicker shift={shift} onDone={onClose} />}
    </Popover>
  );
}

/**
 * « Trouver un remplaçant » (audit RH v0.633, lot 4) : collègues sous contrat ce jour, du plus simple au plus risqué
 * (alertes que ce shift leur ajouterait). « Lui donner » déplace le shift avec les contrôles habituels.
 */
function ReplacementPicker({ shift, onDone }: { shift: ShiftView; onDone: () => void }) {
  const { pending, run } = useRun();
  const [list, setList] = useState<ReplacementSuggestion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const tone = { ok: "text-success", warning: "text-warning", danger: "text-danger" } as const;
  return (
    <div className="mt-3 border-t border-border pt-2" data-replacements>
      {list === null ? (
        <button
          type="button"
          disabled={loading}
          className={cn(btnGhost, "text-accent")}
          onClick={() =>
            startLoading(async () => {
              setErr(null);
              const r = await gesteSansCoupure(replacementsDnd(shift.id));
              if (r.ok) setList(r.suggestions);
              else setErr(r.message);
            })
          }
        >
          {loading ? "Recherche…" : "Trouver un remplaçant"}
        </button>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted">Personne d&apos;autre sous contrat ce jour-là.</p>
      ) : (
        <ul className="space-y-1.5">
          {list.map((c) => (
            <li key={c.id} className="flex items-start gap-2 text-xs" data-replacement={c.level}>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-fg">
                  {c.name}
                  <span className="text-muted">
                    {" "}
                    · {c.team}
                    {c.loanFrom ? ` · prêt ${deLieu(c.loanFrom)}` : ""} · {Math.floor(c.weekMinutes / 60)} h
                    {String(c.weekMinutes % 60).padStart(2, "0")} cette semaine
                  </span>
                </p>
                <p className={tone[c.level]}>
                  {c.added.length ? c.added.map((a) => a.message).join(" · ") : "Aucune alerte ajoutée"}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                className={cn(btn, "shrink-0")}
                onClick={() => run(moveShiftDnd({ id: shift.id, employeeId: c.id }), (r) => r.ok && onDone())}
              >
                Lui donner
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && (
        <p role="alert" className="text-xs text-danger">
          {err}
        </p>
      )}
    </div>
  );
}

/**
 * Ligne d'un salarié dans la frise du jour (v0.285) : glisser sur une zone vide dessine un nouveau shift
 * (pas de 15 min, enregistré au lâcher) ; un simple clic ouvre le volet « Nouveau shift ».
 * Les barres des shifts (enfants) se déplacent et s'étirent elles-mêmes.
 */
export function DayTrack({
  cell,
  from,
  to,
  note,
  children,
}: {
  cell: CellInfo;
  from: number;
  to: number;
  note?: string | null;
  children?: ReactNode;
}) {
  const g = useGrid();
  const { pending, run } = useRun();
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; left: number; width: number; moved: boolean } | null>(null);
  const [draw, setDraw] = useState<{ s: number; e: number } | null>(null);
  const canEdit = g.canManage;
  const at = (clientX: number, d: NonNullable<typeof drag.current>) => {
    const m = from + ((clientX - d.left) / d.width) * (to - from);
    return Math.min(Math.max(Math.round(m / 15) * 15, from), to);
  };
  const range = (clientX: number, d: NonNullable<typeof drag.current>) => {
    const a = at(d.x0, d),
      b = at(clientX, d);
    return { s: Math.min(a, b), e: Math.max(a, b) };
  };
  const pct = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  const hours: number[] = [];
  for (let h = Math.ceil(from / 120) * 120; h < to; h += 120) if (h > from) hours.push(h);
  return (
    <div
      ref={ref}
      data-day-track={`${cell.employeeId ?? `equipe:${cell.team}`}|${cell.date}`}
      title={canEdit ? "Glisser sur une zone vide pour dessiner un shift, clic pour en ajouter un" : undefined}
      className={cn(
        "relative h-8 touch-pan-y rounded-md bg-surface-2",
        canEdit && "cursor-crosshair",
        pending && "opacity-60",
      )}
      onPointerDown={(ev) => {
        if (!canEdit || ev.button !== 0) return;
        const t = ev.target as HTMLElement;
        if (t !== ev.currentTarget && t.dataset.trackBg === undefined) return;
        const r = ev.currentTarget.getBoundingClientRect();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        drag.current = { x0: ev.clientX, left: r.left, width: r.width, moved: false };
      }}
      onPointerMove={(ev) => {
        const d = drag.current;
        if (!d) return;
        const r = range(ev.clientX, d);
        if (r.e - r.s >= 15) {
          d.moved = true;
          setDraw(r);
        }
      }}
      onPointerUp={(ev) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        const r = range(ev.clientX, d);
        if (!d.moved || r.e - r.s < 15) {
          setDraw(null);
          g.openCreate(cell);
          return;
        }
        const hh = (m: number) => {
          const x = ((m % 1440) + 1440) % 1440;
          return `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
        };
        run(
          quickSaveShift({
            establishmentId: g.establishmentId,
            employeeId: cell.employeeId,
            team: cell.employeeId ? null : cell.team,
            date: cell.date,
            startTime: hh(r.s),
            endTime: hh(r.e),
            breakMinutes: "",
            tag: "",
          }),
          () => setDraw(null),
        );
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDraw(null);
      }}
    >
      {hours.map((h) => (
        <span
          key={h}
          aria-hidden
          data-track-bg
          className="absolute inset-y-0 w-px bg-border/70"
          style={{ left: pct(h) }}
        />
      ))}
      {note && (
        <span
          data-track-bg
          className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs italic text-muted"
        >
          {note}
        </span>
      )}
      {children}
      {draw && (
        <div
          data-track-draw
          className="num pointer-events-none absolute inset-y-0 z-[2] flex items-center justify-center overflow-hidden whitespace-nowrap rounded-md border-2 border-dashed border-accent bg-accent/15 text-xs font-semibold text-accent"
          style={{ left: pct(draw.s), width: pct(from + draw.e - draw.s) }}
        >
          {hmLabel(toHHMM(draw.s))} - {hmLabel(toHHMM(draw.e))} · {durLabel(draw.e - draw.s)}
        </div>
      )}
    </div>
  );
}

/* ───────── Repos et absences ───────── */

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

/* ───────── Barre d'outils ───────── */

/** Recherche d'un collaborateur : masque les autres lignes (filtre CSS, aucun rechargement). */
export function EmployeeSearch() {
  const [q, setQ] = useState("");
  const norm = sansAccent(q).trim().replace(/["\\]/g, "");
  return (
    <>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Chercher un salarié"
        aria-label="Chercher un salarié"
        className="h-10 w-56 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1 rounded-btn border border-border bg-surface px-3 text-meta text-fg placeholder:text-muted focus:border-accent focus:outline-none"
      />
      {norm && <style>{`[data-employee-name]:not([data-employee-name*="${norm}"]){display:none}`}</style>}
    </>
  );
}

/** Choix de l'établissement : la page change dès la sélection. */
export function EstablishmentSelect({
  options,
  value,
  hrefFor,
}: {
  options: { id: string; name: string }[];
  value: string;
  hrefFor: Record<string, string>;
}) {
  const router = useRouter();
  return (
    <select
      aria-label="Établissement"
      value={value}
      onChange={(e) => router.push(hrefFor[e.target.value]!)}
      className="h-10 max-w-[220px] min-w-0 max-sm:flex-1 rounded-btn border border-border bg-surface px-2 text-meta font-medium text-fg focus:border-accent focus:outline-none"
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

/** Menu « … » : actions moins fréquentes, sans encombrer la barre. */
export function MoreMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, []);
  return (
    <details ref={ref} className="relative" data-more-menu>
      <summary
        aria-label="Autres actions"
        title="Autres actions"
        className="grid h-10 w-9 cursor-pointer list-none place-items-center justify-center rounded-btn border border-border bg-surface text-fg shadow-xs hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
      >
        <span aria-hidden className="text-base leading-none">
          ⋯
        </span>
      </summary>
      <div
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("a[href]") && ref.current) ref.current.open = false;
        }}
        className="absolute right-0 z-30 mt-1 w-64 space-y-0.5 rounded-xl border border-border bg-surface p-1.5 text-meta shadow-pop"
      >
        {children}
      </div>
    </details>
  );
}

/**
 * Semaine affichée : un clic ouvre un calendrier pour aller directement à n'importe quel jour, passé ou à venir
 * (la semaine qui le contient s'affiche ; en vue jour, ce jour-là).
 */
export function WeekPicker({
  label,
  value,
  base,
  vue,
}: {
  label: string;
  value: string;
  base: string;
  vue: "semaine" | "jour" | "heures";
}) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const go = (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    router.push(
      `${base}&semaine=${d}${vue === "jour" ? `&vue=jour&jour=${d}` : vue === "heures" ? "&vue=heures" : ""}`,
      { scroll: false },
    );
  };
  return (
    <span className="relative inline-flex max-sm:flex-1" data-week-picker>
      <button
        type="button"
        title="Choisir une date"
        aria-label={`Semaine affichée : ${label}. Choisir une autre date`}
        onClick={() => {
          const i = ref.current;
          if (!i) return;
          try {
            i.showPicker();
          } catch {
            i.focus();
          }
        }}
        className="num flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-3 text-meta font-medium shadow-xs hover:bg-surface-2 max-sm:w-full"
      >
        {label}
      </button>
      <input
        // Semaine changée par les flèches : le calendrier repart de la semaine affichée.
        key={value}
        ref={ref}
        type="date"
        defaultValue={value}
        aria-label="Aller à la date"
        tabIndex={-1}
        onChange={(e) => go(e.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </span>
  );
}

/* ───────── Planning comme un tableur (audit RH du 20/12, lot 2, maquette validée par Jonas le 20/12) ───────── */

const cellKey = (c: { employeeId: string | null; team: string; date: string }) =>
  `${c.employeeId ?? `equipe:${c.team}`}|${c.date}`;

/** Shift et case sous la souris : cible de Ctrl+C / Ctrl+V. */
const hover: { shift: string | null; cell: CellInfo | null } = { shift: null, cell: null };

type UndoEntry = { before: ShiftState[]; after: ShiftState[] };
type Armed = {
  before: Map<string, ShiftState>;
  week: string;
  message: string | null;
  entry: UndoEntry | null;
  until: number;
};
type HistoryActions = Omit<History, "canUndo" | "canRedo" | "pending">;
type History = {
  arm: () => Armed | null;
  settle: (a: Armed, r: DndResult) => void;
  /** Fenêtre « Modifier le shift » : la réussite redirige sans rien rendre, le message est donc donné d'avance. */
  expect: (message: string) => () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  pending: boolean;
};

/** Shifts changés entre deux états de la semaine : ceux d'avant (modifiés ou supprimés) et d'après (modifiés ou créés). */
function diffStates(a: Map<string, ShiftState>, b: Map<string, ShiftState>): UndoEntry | null {
  const before: ShiftState[] = [],
    after: ShiftState[] = [];
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) before.push(x);
    else if (JSON.stringify(x) !== JSON.stringify(y)) {
      before.push(x);
      after.push(y);
    }
  }
  for (const [id, y] of b) if (!a.has(id)) after.push(y);
  return before.length || after.length ? { before, after } : null;
}

/**
 * Mémoire des changements de la grille : chaque action (glisser, fenêtre rapide, coller, supprimer…) compare l'état
 * des shifts de la semaine avant et après ; « Annuler » remet l'état d'avant, « Rétablir » celui d'après. Les absences
 * ne sont pas concernées. 50 changements au plus ; tout passe par le serveur, avec les contrôles habituels.
 */
function useHistory(establishmentId: string, week: string, state: ShiftState[], enabled: boolean): History {
  // Photo de la semaine affichée, mise à jour après chaque rendu venu du serveur (lue seulement dans les événements).
  const now = useRef(new Map<string, ShiftState>());
  const armed = useRef<Armed | null>(null);
  const shownWeek = useRef(week);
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
    toast({ ok: true, message: a.message, undo: () => apply(false) });
    if (armed.current === a) armed.current = null;
  };

  useEffect(() => {
    const next = new Map(state.map((x) => [x.id, x]));
    now.current = next;
    shownWeek.current = week;
    const a = armed.current;
    if (!a || a.entry) return;
    // Autre semaine affichée entre-temps : la comparer à la précédente ferait passer tous ses shifts pour des changements.
    if (Date.now() > a.until || a.week !== week) {
      armed.current = null;
      return;
    }
    const e = diffStates(a.before, next);
    if (!e) return;
    a.entry = e;
    setUndoS((u) => [...u.slice(-49), e]);
    setRedoS(() => []);
    offer(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la nouvelle photo de la semaine déclenche la comparaison
  }, [state]);

  return {
    arm: () => {
      if (!enabled) return null;
      armed.current = {
        before: now.current,
        week: shownWeek.current,
        message: null,
        entry: null,
        until: Number.POSITIVE_INFINITY,
      };
      return armed.current;
    },
    expect: (message) => {
      if (!enabled) return () => {};
      const a: Armed = {
        before: now.current,
        week: shownWeek.current,
        message,
        entry: null,
        until: Date.now() + 15_000,
      };
      armed.current = a;
      return () => {
        if (armed.current === a) armed.current = null;
      };
    },
    settle: (a, r) => {
      if (armed.current !== a && !a.entry) return;
      if (!r.ok) {
        if (armed.current === a) armed.current = null;
        return;
      }
      a.message = r.message;
      a.until = Date.now() + 5000;
      offer(a);
    },
    undo: () => apply(false),
    redo: () => apply(true),
    canUndo: undoS.length > 0,
    canRedo: redoS.length > 0,
    pending,
  };
}

function pasteShift(g: GridCtx, run: ReturnType<typeof useRun>["run"], cell: CellInfo) {
  const { copied } = g.live.get();
  if (!copied) return;
  run(moveShiftDnd({ id: copied, employeeId: cell.employeeId, team: cell.team, date: cell.date, copy: true }));
}

/** Raccourcis de la grille (sans encadré d'aide, choix de Jonas) : Ctrl+Z, Ctrl+Y, Ctrl+C / Ctrl+V au survol, Échap. */
function GridKeys() {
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

/** Saisie des horaires directement dans la case (double-clic) : « 9h30-14h30 » puis Entrée ; Échap annule. */
function TypeHours({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [v, setV] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <div className="absolute inset-x-1 top-1 z-30" data-type-hours>
      <input
        autoFocus
        value={v}
        disabled={pending}
        onChange={(e) => {
          setV(e.target.value);
          setBad(false);
        }}
        onBlur={() => !v.trim() && onDone()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onDone();
          } else if (e.key === "Enter") {
            e.preventDefault();
            const h = parseTypedHours(v);
            if (!h) return setBad(true);
            run(
              quickSaveShift({
                establishmentId: g.establishmentId,
                employeeId: cell.employeeId,
                team: cell.employeeId ? null : cell.team,
                date: cell.date,
                ...h,
                breakMinutes: "",
                tag: "",
              }),
              (r) => r.ok && onDone(),
            );
          }
        }}
        placeholder="9h30-14h30"
        aria-label={`Horaires ${cell.employeeName ? deNom(cell.employeeName) : `à pourvoir en ${cell.team}`} le ${cell.dateLabel}`}
        aria-invalid={bad || undefined}
        className={cn(
          "num w-full rounded-lg border-2 bg-surface px-2 py-1.5 text-sm font-semibold text-fg shadow-pop outline-none",
          bad ? "border-danger" : "border-accent",
        )}
      />
      <span className="mt-1 block whitespace-nowrap rounded-md bg-fg px-2 py-1 text-xs text-bg shadow-pop">
        {bad ? "Exemple : 9h30-14h30 ou 18-23" : "Tapez les horaires, Entrée pour valider"}
      </span>
    </div>
  );
}
