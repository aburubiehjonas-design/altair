"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { saveTaskAction } from "../actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
export type TaskInitial = {
  id?: string;
  title: string;
  instructions: string;
  category: string;
  frequency: string;
  weekdays: number[];
  monthDay: string;
  onceDate: string;
  dueTime: string;
  assigneeUserId: string;
  team: string;
  photoRequired: boolean;
};
type Opt = { code: string; label: string };

export function TaskForm({
  establishmentId,
  initial,
  frequencies,
  categories,
  weekdays,
  users,
  teams = [],
}: {
  establishmentId: string;
  initial: TaskInitial;
  frequencies: readonly Opt[];
  categories: readonly Opt[];
  weekdays: readonly { n: number; short: string }[];
  users: { id: string; name: string }[];
  teams?: string[];
}) {
  const [s, action, pending] = useActionState(saveTaskAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [freq, setFreq] = useState(initial.frequency);
  const [days, setDays] = useState<number[]>(initial.weekdays);
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success" && !initial.id) {
    setFreq("daily");
    setDays([]);
  }
  useEffect(() => {
    if (s.status === "success" && !initial.id) {
      ref.current?.reset();
    }
  }, [s, initial.id]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="frequency" value={freq} />
      {days.map((d) => (
        <input key={d} type="hidden" name="weekday" value={d} />
      ))}
      <div>
        <Label htmlFor="t-title" required>
          Tâche
        </Label>
        <Input
          id="t-title"
          name="title"
          required
          maxLength={120}
          defaultValue={initial.title}
          placeholder="Ex. Commande boucher, sortir les poubelles"
        />
      </div>
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg/90">Quand</legend>
        <div className="grid grid-cols-2 gap-2">
          {frequencies.map((f) => (
            <button
              key={f.code}
              type="button"
              aria-pressed={freq === f.code}
              onClick={() => setFreq(f.code)}
              className={`min-h-11 rounded-btn border px-2 text-xs font-semibold text-fg ${freq === f.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </fieldset>
      {freq === "weekly" && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Jours de la semaine">
          {weekdays.map((w) => {
            const on = days.includes(w.n);
            return (
              <button
                key={w.n}
                type="button"
                aria-pressed={on}
                onClick={() => setDays((d) => (on ? d.filter((x) => x !== w.n) : [...d, w.n]))}
                className={`h-11 w-12 rounded-btn border text-sm font-semibold text-fg ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
              >
                {w.short}
              </button>
            );
          })}
        </div>
      )}
      {freq === "monthly" && (
        <div>
          <Label htmlFor="t-md" required>
            Jour du mois
          </Label>
          <Input
            id="t-md"
            name="monthDay"
            type="number"
            min={1}
            max={31}
            defaultValue={initial.monthDay}
            placeholder="1 à 31 (31 = dernier jour)"
          />
        </div>
      )}
      {freq === "once" && (
        <div>
          <Label htmlFor="t-od" required>
            Date
          </Label>
          <Input id="t-od" name="onceDate" type="date" defaultValue={initial.onceDate} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="t-due">Avant (heure)</Label>
          <Input id="t-due" name="dueTime" type="time" defaultValue={initial.dueTime} />
        </div>
        <div>
          <Label htmlFor="t-cat">Catégorie</Label>
          <Select id="t-cat" name="category" defaultValue={initial.category}>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="t-who">Pour</Label>
        <Select
          id="t-who"
          name="assigneeUserId"
          defaultValue={initial.assigneeUserId || (initial.team ? `team:${initial.team}` : "")}
        >
          <option value="">Toute l&apos;équipe</option>
          <optgroup label="Une équipe, selon le planning du jour">
            {[...new Set([...(initial.team ? [initial.team] : []), ...teams])].map((t) => (
              <option key={t} value={`team:${t}`}>
                Équipe {t}
              </option>
            ))}
          </optgroup>
          <optgroup label="Une personne">
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </optgroup>
        </Select>
        <p className="mt-1 text-xs text-muted">
          Une équipe : la tâche revient chaque jour à qui y travaille au planning (à l&apos;heure limite si elle est
          fixée).
        </p>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="photoRequired"
          defaultChecked={initial.photoRequired}
          className="h-4 w-4 shrink-0 accent-[var(--accent)]"
        />
        Photo de preuve exigée pour cocher la tâche
      </label>
      <div>
        <Label htmlFor="t-ins">Consignes (procédure)</Label>
        <textarea
          id="t-ins"
          name="instructions"
          maxLength={2000}
          rows={3}
          defaultValue={initial.instructions}
          className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs placeholder:text-muted"
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : initial.id ? "Enregistrer" : "Ajouter la tâche"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
