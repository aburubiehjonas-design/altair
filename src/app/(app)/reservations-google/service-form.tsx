"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useActionState, useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { saveServiceAction } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
const DAYS = [
  [1, "Lun"],
  [2, "Mar"],
  [3, "Mer"],
  [4, "Jeu"],
  [5, "Ven"],
  [6, "Sam"],
  [7, "Dim"],
] as const;
export type ServiceInitial = {
  id?: string;
  name: string;
  weekdays: number[];
  firstTime: string;
  lastTime: string;
  slotMinutes: number;
  slotCapacity: string;
  serviceCapacity: string;
  durationMinutes: number;
  active: boolean;
};

const joursTries = (d: number[]) => [...d].sort().join(",");

export function ServiceForm({ establishmentId, initial }: { establishmentId: string; initial: ServiceInitial }) {
  const [s, action, pending] = useActionState(sansCoupure(saveServiceAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [days, setDays] = useState<number[]>(initial.weekdays);
  const [active, setActive] = useState(initial.active);
  // Jours et case « Ouvert » tels qu'affichés au départ : ils ne suivent pas la page si un collègue les change.
  const [vus, setVus] = useState({ weekdays: joursTries(initial.weekdays), active: initial.active });
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success") {
    if (initial.id) setVus({ weekdays: joursTries(days), active });
    else setDays([1, 2, 3, 4, 5, 6, 7]);
  }
  useEffect(() => {
    if (s.status === "success" && !initial.id) {
      ref.current?.reset();
    }
  }, [s, initial.id]);
  const p = initial.id ?? "new";
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-3">
      {initial.id && <OpenedSince />}
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.id && (
        <input
          type="hidden"
          name={CHAMPS_LUS}
          value={champsLus({
            name: initial.name,
            weekdays: vus.weekdays,
            firstTime: initial.firstTime,
            lastTime: initial.lastTime,
            slotMinutes: String(initial.slotMinutes),
            slotCapacity: initial.slotCapacity,
            serviceCapacity: initial.serviceCapacity,
            durationMinutes: String(initial.durationMinutes),
            active: vus.active ? "1" : "0",
          })}
        />
      )}
      <input type="hidden" name="weekdays" value={joursTries(days)} />
      <input type="hidden" name="active" value={active ? "1" : "0"} />
      {days.map((d) => (
        <input key={d} type="hidden" name="weekday" value={d} />
      ))}
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Label htmlFor={`${p}-name`} required>
            Service
          </Label>
          <Input
            id={`${p}-name`}
            name="name"
            required
            maxLength={40}
            defaultValue={initial.name}
            placeholder="Midi, Soir, Brunch…"
          />
        </div>
        {initial.id && (
          <label className="flex h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Ouvert
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jours d'ouverture">
        {DAYS.map(([n, l]) => {
          const on = days.includes(n);
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              onClick={() => setDays((d) => (on ? d.filter((x) => x !== n) : [...d, n]))}
              className={`h-11 w-12 rounded-btn border text-sm font-semibold lg:h-9 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface text-muted hover:border-border-strong hover:bg-surface-2"}`}
            >
              {l}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor={`${p}-first`} required>
            Première arrivée
          </Label>
          <Input id={`${p}-first`} name="firstTime" type="time" required defaultValue={initial.firstTime} />
        </div>
        <div>
          <Label htmlFor={`${p}-last`} required>
            Dernière arrivée
          </Label>
          <Input id={`${p}-last`} name="lastTime" type="time" required defaultValue={initial.lastTime} />
        </div>
        <div>
          <Label htmlFor={`${p}-slot`}>Créneaux</Label>
          <Select id={`${p}-slot`} name="slotMinutes" defaultValue={String(initial.slotMinutes)}>
            <option value="15">15 min</option>
            <option value="30">30 min</option>
            <option value="60">1 h</option>
          </Select>
        </div>
        <div>
          <Label htmlFor={`${p}-sc`}>Couverts par créneau</Label>
          <Input
            id={`${p}-sc`}
            name="slotCapacity"
            inputMode="numeric"
            defaultValue={initial.slotCapacity}
            placeholder="Sans limite"
          />
        </div>
        <div>
          <Label htmlFor={`${p}-svc`}>Couverts par service</Label>
          <Input
            id={`${p}-svc`}
            name="serviceCapacity"
            inputMode="numeric"
            defaultValue={initial.serviceCapacity}
            placeholder="Sans limite"
          />
        </div>
        <div>
          <Label htmlFor={`${p}-dur`}>Durée d&apos;une table (min)</Label>
          <Input
            id={`${p}-dur`}
            name="durationMinutes"
            inputMode="numeric"
            required
            defaultValue={String(initial.durationMinutes)}
          />
        </div>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : initial.id ? "Enregistrer" : "Ajouter le service"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
