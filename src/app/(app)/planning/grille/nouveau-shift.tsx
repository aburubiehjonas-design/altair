"use client";
/** Formulaire « Nouveau shift » du volet. */
import { ControleSaisie } from "../controle-saisie";
import { MealStepper } from "./repas";
import { trouveMots } from "@/lib/format/sans-accent";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import { Plus, Trash2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { pointsAilleurs } from "@/lib/team/ailleurs-pack";
import { SHIFT_TAGS } from "@/lib/team/planning";
import { quickCreateShifts } from "../actions";
import { type CellInfo, useGrid, type Template } from "./etat";
import { useRun } from "./gestes";
import { field, lbl, btnPrimary, btnGhost } from "./fenetre";
import { longDate } from "./heures";

const count = (n: number) => (
  <span className="rounded-full bg-surface-2 px-1.5 text-xs font-semibold text-muted">{n}</span>
);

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
  const shown = options.filter((o) => !q || trouveMots(o.label, q));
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

/** Reprise après une coupure (second service du même jour). */
type Split = { start: string; end: string };
type Break = { minutes: string; paid: boolean };
type Setter<T> = Dispatch<SetStateAction<T>>;

function TemplateAndName({
  tpls,
  tpl,
  pick,
  tag,
  setTag,
}: {
  tpls: Template[];
  tpl: string;
  pick: (id: string) => void;
  tag: string;
  setTag: Setter<string>;
}) {
  return (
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
  );
}

function Hours({
  start,
  setStart,
  end,
  setEnd,
  split,
  setSplit,
}: {
  start: string;
  setStart: Setter<string>;
  end: string;
  setEnd: Setter<string>;
  split: Split | null;
  setSplit: Setter<Split | null>;
}) {
  return (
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
          value={start}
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
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          className={cn(field, "h-9 w-28")}
        />
      </div>
      <ControleSaisie v={{ employeeId: null, date: "", startTime: start, endTime: end, pause: "" }} />
      <SecondService split={split} setSplit={setSplit} />
    </div>
  );
}

function SecondService({ split, setSplit }: { split: Split | null; setSplit: Setter<Split | null> }) {
  if (!split)
    return (
      <button
        type="button"
        onClick={() => setSplit({ start: "", end: "" })}
        className="mt-2 flex items-center gap-1.5 text-meta font-medium text-fg hover:text-accent"
      >
        <Plus className="h-4 w-4" />
        Ajouter une coupure
      </button>
    );
  return (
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
  );
}

function Breaks({ breaks, setBreaks }: { breaks: Break[]; setBreaks: Setter<Break[]> }) {
  return (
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
            onChange={(e) => setBreaks((x) => x.map((y, j) => (j === i ? { ...y, paid: e.target.value === "1" } : y)))}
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
  );
}

function Meals({ meals, setMeals }: { meals: number; setMeals: Setter<number> }) {
  return (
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
          <MealStepper meals={meals} setMeals={setMeals} />
        </div>
      )}
    </div>
  );
}

export function NewShiftForm({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
  const g = useGrid();
  const { pending, run } = useRun();
  const [who, setWho] = useState<string[]>(cell.employeeId ? [cell.employeeId] : []);
  const [dates, setDates] = useState<string[]>([cell.date]);
  const [tpl, setTpl] = useState("");
  const [tag, setTag] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [startTime, setStart] = useState("");
  const [endTime, setEnd] = useState("");
  // v0.273 : coupure (second service du même jour), remplie par l'horaire type ou à la main.
  const [split, setSplit] = useState<Split | null>(null);
  const [breaks, setBreaks] = useState<Break[]>([]);
  const [meals, setMeals] = useState(0);
  const [note, setNote] = useState("");
  const tpls = g.templates.filter((t) => !t.team || t.team === cell.team);
  const pick = (id: string) => {
    setTpl(id);
    const t = tpls.find((x) => x.id === id);
    setColor(t?.color ?? null);
    if (!t) return;
    // Même étiquette et même couleur que l'horaire type glissé sur une case (C12-253).
    setTag(t.tag ?? t.name);
    setStart(t.startTime);
    setEnd(t.endTime);
    setSplit(t.resumeStart && t.resumeEnd ? { start: t.resumeStart, end: t.resumeEnd } : null);
    setBreaks(t.breakMinutes ? [{ minutes: String(t.breakMinutes), paid: false }] : []);
    setMeals(t.meals ?? 0);
  };
  const people = g.employees.map((e) => ({ value: e.id, label: e.name, hint: e.team }));
  const deja = g.ailleurs
    ? pointsAilleurs(g.ailleurs, g.days[0]?.date ?? cell.date, {
        // « Omar Fictif (prêt · Café) » : le restaurant est déjà dit dans la phrase.
        people: g.employees.filter((e) => who.includes(e.id)).map((e) => ({ ...e, name: e.name.split(" (prêt")[0]! })),
        dates,
        services: [{ start: startTime, end: endTime }, ...(split ? [split] : [])],
      })
    : [];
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
        color,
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
          <TemplateAndName tpls={tpls} tpl={tpl} pick={pick} tag={tag} setTag={setTag} />
          <Hours
            start={startTime}
            setStart={setStart}
            end={endTime}
            setEnd={setEnd}
            split={split}
            setSplit={setSplit}
          />
          <div role="status" className="space-y-1 text-sm font-medium text-warning empty:hidden" data-ailleurs-saisie>
            {deja.slice(0, 5).map((x) => (
              <p key={x}>{x}</p>
            ))}
            {deja.length > 5 && <p>{`Et ${deja.length - 5} de plus.`}</p>}
          </div>
          <Breaks breaks={breaks} setBreaks={setBreaks} />
          <Meals meals={meals} setMeals={setMeals} />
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
