"use client";
/** Formulaire « Nouvelle absence » du volet. */
import { trouveMots } from "@/lib/format/sans-accent";
import { HolidayHint } from "../holiday-hint";
import { useState } from "react";
import { cn } from "@/components/ui/cn";
import { ABSENCE_KINDS, ABSENCE_PARTS, FREQUENT_ABSENCE_KINDS } from "@/lib/team/planning";
import { quickSetAbsence } from "../actions";
import { type CellInfo, useGrid } from "./etat";
import { useRun } from "./gestes";
import { field, lbl, btnPrimary } from "./fenetre";
import { longDate } from "./heures";

export function NewAbsenceForm({ cell, onDone }: { cell: CellInfo; onDone: () => void }) {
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
  const match = (k: { label: string }) => !q || trouveMots(k.label, q);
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
        aria-pressed={kind === k.code}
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
