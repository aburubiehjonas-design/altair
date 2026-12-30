"use client";
/** Petite fenêtre d'un shift : horaires, repas, validation, remplaçant. */
import { ControleSaisie } from "../controle-saisie";
import { MealStepper } from "./repas";
import { deLieu } from "@/lib/format/lieu";
import { useState, useTransition } from "react";
import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { Check, Copy, Undo2, UtensilsCrossed } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { ReplacementSuggestion } from "@/lib/team/replacement";
import { SHIFT_TAGS, shiftVu } from "@/lib/team/planning";
import {
  moveShiftDnd,
  replacementsDnd,
  quickDeleteShift,
  quickSaveShift,
  quickValidateShift,
  quickUnvalidateShift,
  type DndResult,
} from "../actions";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { useGrid } from "./etat";
import { toast, useRun } from "./gestes";
import { Popover, field, small, btn, btnPrimary, btnGhost } from "./fenetre";
import { todayParis } from "./heures";
import { type ShiftView } from "./shift";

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

export function ShiftPopover({
  shift,
  anchor,
  onClose,
}: {
  shift: ShiftView;
  anchor: HTMLElement;
  onClose: () => void;
}) {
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
      validated: shift.validated,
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
        <ControleSaisie
          v={{ employeeId: null, date: shift.date, startTime: v.startTime, endTime: v.endTime, pause: v.breakMinutes }}
        />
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
          {meals > 0 && <MealStepper meals={meals} setMeals={setMeals} />}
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
              onClick={() => run(quickUnvalidateShift(shift.id, vu), done)}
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
            onClick={() => run(quickDeleteShift(shift.id, vu), done)}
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
  const g = useGrid();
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
                onClick={() =>
                  run(
                    moveShiftDnd({ id: shift.id, employeeId: c.id, vu: g.history.seen(shift.id) }),
                    (r) => r.ok && onDone(),
                  )
                }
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
