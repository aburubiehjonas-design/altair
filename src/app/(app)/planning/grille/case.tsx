"use client";
/** Une case de la semaine : dépôt, ajout, collage, saisie des horaires au double-clic. */
import { deNom } from "@/lib/format/lieu";
import { Children, useState, type CSSProperties, type ReactNode } from "react";
import { Copy, MoveRight } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { parseTypedHours } from "@/lib/team/planning";
import { dropTemplateDnd, moveAbsenceDnd, moveShiftDnd, quickSaveShift, quickSetAbsence } from "../actions";
import {
  SHIFT_MIME,
  TEMPLATE_MIME,
  FAVORITE_ABSENCE_MIME,
  ABSENCE_MIME,
  ORIGIN_MIME,
  type CellInfo,
  useGrid,
  useLive,
  cellKey,
  hover,
  dragOrigin,
} from "./etat";
import { useRun, pasteShift } from "./gestes";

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
          run(
            moveShiftDnd({
              id: shiftId,
              employeeId: cell.employeeId,
              team: cell.team,
              date: cell.date,
              copy,
              // Une copie laisse l'original en place : rien à protéger.
              vu: copy ? "" : g.history.seen(shiftId),
            }),
          );
        else {
          const a = JSON.parse(abs) as { ids: string[]; date: string };
          const dayOffset = Math.round((Date.parse(cell.date) - Date.parse(a.date)) / 86_400_000);
          run(moveAbsenceDnd({ ids: a.ids, employeeId: cell.employeeId!, dayOffset, copy }));
        }
      }}
    >
      {(over === "move" || over === "copy") && <DropHalves active={over} />}
      {canEdit && typing && <TypeHours cell={cell} onDone={() => g.setTyping(null)} />}
      <div
        data-cell-bg
        className={cn("pl-fond flex flex-col gap-1", compact ? "min-h-[22px]" : "min-h-[52px]")}
        style={nombreDeCartes(children)}
      >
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

/**
 * Nombre de cartes d'une case, d'où grille.css tire la hauteur à réserver tant qu'elle est hors de l'écran, donc pas
 * dessinée. Deux cartes (midi et soir) est la valeur de la feuille de style : rien à écrire.
 */
const nombreDeCartes = (children: ReactNode): CSSProperties | undefined => {
  const n = Children.toArray(children).length;
  return n === 2 ? undefined : ({ "--n": n } as CSSProperties);
};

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
