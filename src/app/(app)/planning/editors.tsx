"use client";
import { useActionState } from "react";
import { deleteShiftAction, duplicateWeekAction, publishWeekAction, removeAbsenceAction, saveShiftAction, setAbsenceAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ABSENCE_KINDS, ABSENCE_PARTS, SHIFT_TAGS } from "@/lib/team/planning";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };
const Msg = ({ s }: { s: ActionState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;

type Ctx = { establishmentId: string; vue: string };
const Hidden = ({ c }: { c: Ctx }) => <><input type="hidden" name="establishmentId" value={c.establishmentId} /><input type="hidden" name="vue" value={c.vue} /></>;

export function ShiftEditor({ c, employees, teams, shift, defaults }: {
  c: Ctx;
  employees: { id: string; name: string; team: string }[];
  teams: string[];
  shift?: { id: string; employeeId: string | null; team: string; date: string; startTime: string; endTime: string; breakMinutes: number; tag: string | null; note: string | null };
  defaults?: { employeeId?: string; team?: string; date: string };
}) {
  const [s, a, p] = useActionState(saveShiftAction, init);
  const [ds, da, dp] = useActionState(deleteShiftAction, init);
  const fe = s.fieldErrors;
  const v = shift ?? { employeeId: defaults?.employeeId ?? null, team: defaults?.team ?? "", date: defaults?.date ?? "", startTime: "", endTime: "", breakMinutes: 0, tag: null, note: null };
  return (
    <div className="space-y-3">
      <form action={a} className="space-y-3">
        <Hidden c={c} />
        {shift && <input type="hidden" name="id" value={shift.id} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Label htmlFor="sh-emp">Salarié</Label>
            <Select id="sh-emp" name="employeeId" defaultValue={v.employeeId ?? ""}>
              <option value="">À pourvoir (sans salarié)</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.team}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="sh-team">Équipe (si à pourvoir)</Label>
            <Input id="sh-team" name="team" list="sh-teams" defaultValue={v.team} />
            <datalist id="sh-teams">{teams.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <div><Label htmlFor="sh-date" required>Jour</Label><Input id="sh-date" name="date" type="date" defaultValue={v.date} aria-invalid={!!fe.date} /></div>
          <div><Label htmlFor="sh-start" required>Début</Label><Input id="sh-start" name="startTime" type="time" defaultValue={v.startTime} aria-invalid={!!fe.startTime} /></div>
          <div><Label htmlFor="sh-end" required>Fin</Label><Input id="sh-end" name="endTime" type="time" defaultValue={v.endTime} aria-invalid={!!fe.endTime} /><p className="mt-1 text-[11px] text-muted">Avant le début = après minuit</p></div>
          <div><Label htmlFor="sh-break">Pause (minutes)</Label><Input id="sh-break" name="breakMinutes" inputMode="numeric" defaultValue={String(v.breakMinutes || "")} placeholder="0" aria-invalid={!!fe.breakMinutes} /></div>
          <div>
            <Label htmlFor="sh-tag">Étiquette</Label>
            <Input id="sh-tag" name="tag" list="sh-tags" defaultValue={v.tag ?? ""} placeholder="Matin, Fermeture…" />
            <datalist id="sh-tags">{SHIFT_TAGS.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <div><Label htmlFor="sh-note">Note</Label><Input id="sh-note" name="note" defaultValue={v.note ?? ""} /></div>
        </div>
        <Button type="submit" size="sm" disabled={p}>{p ? "Enregistrement…" : shift ? "Enregistrer le shift" : "Ajouter le shift"}</Button>
        <Msg s={s} />
      </form>
      {shift && (
        <form action={da}>
          <Hidden c={c} /><input type="hidden" name="id" value={shift.id} /><input type="hidden" name="date" value={shift.date} />
          <Button type="submit" size="sm" variant="danger" disabled={dp}>Supprimer ce shift</Button>
          <Msg s={ds} />
        </form>
      )}
    </div>
  );
}

export function AbsenceEditor({ c, employee, date, existing }: { c: Ctx; employee: { id: string; name: string }; date: string; existing: { id: string; label: string }[] }) {
  const [s, a, p] = useActionState(setAbsenceAction, init);
  const [rs, ra] = useActionState(removeAbsenceAction, init);
  return (
    <div className="space-y-3">
      {existing.length > 0 && (
        <ul className="space-y-1 text-sm">
          {existing.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2">
              <span>{x.label}</span>
              <form action={ra}><Hidden c={c} /><input type="hidden" name="id" value={x.id} /><input type="hidden" name="date" value={date} /><button className="text-xs text-muted hover:text-danger">Retirer</button></form>
            </li>
          ))}
          <Msg s={rs} />
        </ul>
      )}
      <form action={a} className="space-y-3">
        <Hidden c={c} />
        <input type="hidden" name="employeeId" value={employee.id} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="ab-kind" required>Type</Label><Select id="ab-kind" name="kind" defaultValue="repos_hebdo">{ABSENCE_KINDS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
          <div><Label htmlFor="ab-part">Durée</Label><Select id="ab-part" name="part" defaultValue="journee">{ABSENCE_PARTS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
          <div><Label htmlFor="ab-date" required>Du</Label><Input id="ab-date" name="date" type="date" defaultValue={date} /></div>
          <div><Label htmlFor="ab-until">Au (inclus)</Label><Input id="ab-until" name="until" type="date" /></div>
          <div className="sm:col-span-2"><Label htmlFor="ab-note">Note</Label><Input id="ab-note" name="note" /></div>
        </div>
        <Button type="submit" size="sm" variant="secondary" disabled={p}>Poser pour {employee.name}</Button>
        <Msg s={s} />
      </form>
    </div>
  );
}

export function WeekActions({ c, week, published }: { c: Ctx; week: string; published: boolean }) {
  const [ds, da, dp] = useActionState(duplicateWeekAction, init);
  const [ps, pa, pp] = useActionState(publishWeekAction, init);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={da}><Hidden c={c} /><input type="hidden" name="week" value={week} /><Button type="submit" size="sm" variant="secondary" disabled={dp}>{dp ? "Copie…" : "Dupliquer la semaine précédente"}</Button></form>
        <form action={pa}>
          <Hidden c={c} /><input type="hidden" name="week" value={week} /><input type="hidden" name="publish" value="1" />
          <Button type="submit" size="sm" disabled={pp}>{published ? "Republier" : "Publier la semaine"}</Button>
        </form>
        {published && (
          <form action={pa}><Hidden c={c} /><input type="hidden" name="week" value={week} /><input type="hidden" name="publish" value="0" /><Button type="submit" size="sm" variant="ghost" disabled={pp}>Repasser en brouillon</Button></form>
        )}
      </div>
      <Msg s={ds.message ? ds : ps} />
    </div>
  );
}
