"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { ChampsLus, ValeurLue } from "@/components/ui/champs-lus";
import { UtensilsCrossed, X } from "lucide-react";
import { useActionState, useState } from "react";
import {
  addFromTemplateAction,
  bulkDeleteAction,
  deleteShiftAction,
  deleteTemplateAction,
  duplicateWeekAction,
  undoDuplicateAction,
  type CopieState,
  saveTemplateAction,
  toggleFavoriteAbsenceAction,
  publishWeekAction,
  removeAbsenceAction,
  saveDayNoteAction,
  saveShiftAction,
  setAbsenceAction,
  setBudgetAction,
  unvalidateShiftAction,
  validateDayAction,
  validateShiftAction,
  type ActionState,
} from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ABSENCE_KINDS, ABSENCE_PARTS, SHIFT_COLORS, SHIFT_TAGS, shiftVu, templateHours } from "@/lib/team/planning";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { cn } from "@/components/ui/cn";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { pluriel } from "@/lib/format/pluriel";
import { HolidayHint, type LeaveRule } from "./holiday-hint";
import { semainesACopier } from "@/lib/team/copie-semaine";
import { ControleSaisie } from "./controle-saisie";
import { useAnnulable } from "./grille/gestes";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };
const Msg = ({ s }: { s: ActionState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

type Ctx = {
  establishmentId: string;
  vue: string;
  leaveRule?: LeaveRule;
  /** Heure où le serveur a préparé l'écran. */ vuA?: string;
};
const Hidden = ({ c }: { c: Ctx }) => (
  <>
    <input type="hidden" name="establishmentId" value={c.establishmentId} />
    <input type="hidden" name="vue" value={c.vue} />
  </>
);

/** Le shift tel qu'il était à l'ouverture, comme la saisie ; puis tel que le serveur vient de l'annoncer. */
function useVu(s: ActionState, first: () => string): string {
  const [vu, setVu] = useState(first);
  const [reponse, setReponse] = useState(s);
  if (reponse !== s) {
    setReponse(s);
    if (s.vu) setVu(s.vu);
  }
  return vu;
}

export function ShiftEditor({
  c,
  employees,
  teams,
  shift,
  defaults,
  templates = [],
  semaine,
}: {
  c: Ctx;
  /** Shifts et absences de la semaine : ce que la saisie chevauche se dit avant d'enregistrer. */
  semaine?: React.ComponentProps<typeof ControleSaisie>["semaine"];
  employees: { id: string; name: string; team: string }[];
  teams: string[];
  shift?: {
    id: string;
    employeeId: string | null;
    team: string;
    date: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    tag: string | null;
    note: string | null;
    color: string | null;
    validatedAt?: unknown;
  };
  defaults?: { employeeId?: string; team?: string; date: string };
  templates?: { id: string; name: string; startTime: string; endTime: string; team: string | null }[];
}) {
  const annulable = useAnnulable();
  const [s, a, p] = useActionState(
    sansCoupure(annulable(saveShiftAction, shift ? "Shift modifié" : "Shift ajouté")),
    init,
  );
  const aSubmit = useKeptSubmit(s, a);
  const vu = useVu(s, () => (shift ? shiftVu({ ...shift, meals: undefined, validated: !!shift.validatedAt }) : ""));
  const [ds, da, dp] = useActionState(sansCoupure(annulable(deleteShiftAction, "Shift supprimé")), init);
  const daSubmit = useKeptSubmit(ds, da);
  const dvu = useVu(ds, () => (shift ? shiftVu({ ...shift, meals: undefined, validated: !!shift.validatedAt }) : ""));
  const fe = s.fieldErrors;
  const v = shift ?? {
    employeeId: defaults?.employeeId ?? null,
    team: defaults?.team ?? "",
    date: defaults?.date ?? "",
    startTime: "",
    endTime: "",
    breakMinutes: 0,
    tag: null,
    note: null,
    color: null,
  };
  const [lu, setLu] = useState({
    employeeId: v.employeeId,
    date: v.date,
    startTime: v.startTime,
    endTime: v.endTime,
    pause: String(v.breakMinutes || ""),
  });
  return (
    <div className="space-y-3">
      {!shift && defaults && templates.length > 0 && (
        <TemplateQuickAdd c={c} templates={templates} defaults={defaults} />
      )}
      <form
        action={a}
        onSubmit={aSubmit}
        onChange={(e) => {
          const f = new FormData(e.currentTarget);
          setLu({
            employeeId: String(f.get("employeeId") ?? "") || null,
            date: String(f.get("date") ?? ""),
            startTime: String(f.get("startTime") ?? ""),
            endTime: String(f.get("endTime") ?? ""),
            pause: String(f.get("breakMinutes") ?? ""),
          });
        }}
        className="space-y-3"
      >
        <Hidden c={c} />
        {shift && <input type="hidden" name="id" value={shift.id} />}
        {vu && <input type="hidden" name="vu" value={vu} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Label htmlFor="sh-emp">Salarié</Label>
            <Select id="sh-emp" name="employeeId" defaultValue={v.employeeId ?? ""}>
              <option value="">À pourvoir (sans salarié)</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} · {e.team}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="sh-team">Équipe (si à pourvoir)</Label>
            <Input id="sh-team" name="team" list="sh-teams" defaultValue={v.team} />
            <datalist id="sh-teams">
              {teams.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <Label htmlFor="sh-date" required>
              Jour
            </Label>
            <Input id="sh-date" name="date" type="date" defaultValue={v.date} aria-invalid={!!fe.date} />
          </div>
          <div>
            <Label htmlFor="sh-start" required>
              Début
            </Label>
            <Input
              id="sh-start"
              name="startTime"
              type="time"
              defaultValue={v.startTime}
              aria-invalid={!!fe.startTime}
            />
          </div>
          <div>
            <Label htmlFor="sh-end" required>
              Fin
            </Label>
            <Input id="sh-end" name="endTime" type="time" defaultValue={v.endTime} aria-invalid={!!fe.endTime} />
            <p className="mt-1 text-xs text-muted">Avant le début = après minuit</p>
          </div>
          <div>
            <Label htmlFor="sh-break">Pause (minutes)</Label>
            <Input
              id="sh-break"
              name="breakMinutes"
              inputMode="numeric"
              defaultValue={String(v.breakMinutes || "")}
              placeholder="0"
              aria-invalid={!!fe.breakMinutes}
            />
          </div>
          <ControleSaisie v={{ ...lu, id: shift?.id }} semaine={semaine} />
          <div>
            <Label htmlFor="sh-tag">Étiquette</Label>
            <Input id="sh-tag" name="tag" list="sh-tags" defaultValue={v.tag ?? ""} placeholder="Matin, Fermeture…" />
            <datalist id="sh-tags">
              {SHIFT_TAGS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <Label htmlFor="sh-note">Note</Label>
            <Input id="sh-note" name="note" defaultValue={v.note ?? ""} />
          </div>
          <ColorPicker name="color" value={v.color} />
        </div>
        <Button type="submit" size="sm" disabled={p}>
          {p ? "Enregistrement…" : shift ? "Enregistrer le shift" : "Ajouter le shift"}
        </Button>
        <Msg s={s} />
      </form>
      {shift && (
        <form action={da} onSubmit={daSubmit}>
          <Hidden c={c} />
          <input type="hidden" name="id" value={shift.id} />
          <input type="hidden" name="date" value={shift.date} />
          <input type="hidden" name="vu" value={dvu} />
          <Button type="submit" size="sm" variant="danger" disabled={dp}>
            Supprimer ce shift
          </Button>
          <Msg s={ds} />
        </form>
      )}
    </div>
  );
}

export function AbsenceEditor({
  c,
  employee,
  date,
  existing,
}: {
  c: Ctx;
  employee: { id: string; name: string };
  date: string;
  /** `suite` : la même absence continue sans interruption jusqu'à ce jour. */
  existing: { id: string; label: string; suite?: { until: string; days: number } }[];
}) {
  const [s, a, p] = useActionState(sansCoupure(setAbsenceAction), init);
  const aSubmit = useKeptSubmit(s, a);
  const [rs, ra, rp] = useActionState(sansCoupure(removeAbsenceAction), init);
  const raSubmit = useKeptSubmit(rs, ra);
  const [v, setV] = useState({ kind: "repos_hebdo", part: "journee", date, until: "" });
  return (
    <div className="space-y-3">
      {existing.length > 0 && (
        <ul className="space-y-1 text-sm">
          {existing.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              <span className="mr-auto">{x.label}</span>
              <form action={ra} onSubmit={raSubmit}>
                <Hidden c={c} />
                <input type="hidden" name="id" value={x.id} />
                <input type="hidden" name="date" value={date} />
                <button disabled={rp} className="text-xs text-muted hover:text-danger disabled:opacity-50">
                  {x.suite ? "Retirer ce jour" : "Retirer"}
                </button>
              </form>
              {x.suite && (
                <form action={ra} onSubmit={raSubmit}>
                  <Hidden c={c} />
                  <input type="hidden" name="id" value={x.id} />
                  <input type="hidden" name="date" value={date} />
                  <input type="hidden" name="until" value={x.suite.until} />
                  <button
                    disabled={rp}
                    className="text-xs text-muted hover:text-danger disabled:opacity-50"
                    data-absence-suite
                  >
                    Retirer les {x.suite.days} jours, jusqu&apos;au {x.suite.until.split("-").reverse().join("/")}
                  </button>
                </form>
              )}
            </li>
          ))}
          <Msg s={rs} />
        </ul>
      )}
      <form
        action={a}
        onSubmit={aSubmit}
        onChange={(e) => {
          const f = new FormData(e.currentTarget);
          setV({
            kind: String(f.get("kind")),
            part: String(f.get("part")),
            date: String(f.get("date")),
            until: String(f.get("until")),
          });
        }}
        className="space-y-3"
      >
        <Hidden c={c} />
        <input type="hidden" name="employeeId" value={employee.id} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="ab-kind" required>
              Type
            </Label>
            <Select id="ab-kind" name="kind" defaultValue="repos_hebdo">
              {ABSENCE_KINDS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="ab-part">Durée</Label>
            <Select id="ab-part" name="part" defaultValue="journee">
              {ABSENCE_PARTS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="ab-date" required>
              Du
            </Label>
            <Input id="ab-date" name="date" type="date" defaultValue={date} />
          </div>
          <div>
            <Label htmlFor="ab-until">Au (inclus)</Label>
            <Input id="ab-until" name="until" type="date" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ab-note">Note</Label>
            <Input id="ab-note" name="note" />
          </div>
        </div>
        <HolidayHint kind={v.kind} part={v.part} from={v.date} until={v.until || v.date} rule={c.leaveRule ?? null} />
        <Button type="submit" size="sm" variant="secondary" disabled={p}>
          Poser pour {employee.name}
        </Button>
        <Msg s={s} />
      </form>
    </div>
  );
}

export function WeekActions({ c, week, published }: { c: Ctx; week: string; published: boolean }) {
  const [ps, pa, pp] = useActionState(sansCoupure(publishWeekAction), init);
  const paSubmit = useKeptSubmit(ps, pa);
  const [lu, setLu] = useState<ActionState | null>(null);
  return (
    <div className="flex items-center gap-2" data-week-actions>
      {published && (
        <form action={pa} onSubmit={(e) => confirmSubmit(e, depublier("la semaine"), paSubmit)}>
          <Hidden c={c} />
          <input type="hidden" name="week" value={week} />
          <input type="hidden" name="publish" value="0" />
          <Button type="submit" size="sm" variant="ghost" disabled={pp} className="h-9 text-danger">
            Dépublier
          </Button>
        </form>
      )}
      <form action={pa} onSubmit={paSubmit}>
        <Hidden c={c} />
        <input type="hidden" name="vuA" value={c.vuA} />
        <input type="hidden" name="week" value={week} />
        <input type="hidden" name="publish" value="1" />
        <Button type="submit" size="sm" disabled={pp} className="h-9">
          {published ? (
            "Republier"
          ) : (
            <>
              <span className="sm:hidden">Publier</span>
              <span className="hidden sm:inline">Publier la semaine</span>
            </>
          )}
        </Button>
      </form>
      {ps.message && lu !== ps && (
        <div
          data-publish-result
          className={cn(
            // Au-dessus de la barre d'onglets du téléphone, qui cachait la réponse. Elle reste jusqu'à sa fermeture : le message
            // d'un geste fait ensuite (« Shift ajouté », refus, « Annuler ») prend la même place et passe devant, quelques secondes.
            "[body:has([data-planning-toast])_&]:hidden fixed bottom-[calc(var(--tabbar-h)+0.75rem)] left-1/2 z-50 flex w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 rounded-xl border bg-surface py-1 pl-4 pr-1 text-meta font-medium shadow-pop lg:bottom-5",
            ps.status === "success" ? "border-success/30 text-success" : "border-danger/30 text-danger",
          )}
        >
          <p role="status" className="min-w-0 py-1.5">
            {ps.message}
          </p>
          <button
            type="button"
            onClick={() => setLu(ps)}
            aria-label="Fermer ce message"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:text-fg"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Dépublier prévient les salariés : un doigt posé à côté de « Republier » ne doit pas suffire. */
const depublier = (quoi: string) => ({
  message: `Dépublier ${quoi} ? Les salariés ne verront plus ce planning et en seront prévenus. Vos shifts restent en place, vous pourrez republier.`,
  confirmLabel: "Dépublier",
  danger: true,
});

/** « Dupliquer la semaine précédente », ou une autre : après une fermeture, la précédente est vide (menu ⋯ du planning). */
export function DuplicateWeekButton({ c, week }: { c: Ctx; week: string }) {
  const [ds, da, dp] = useActionState(sansCoupure(duplicateWeekAction), init as CopieState);
  const daSubmit = useKeptSubmit(ds, da);
  const [us, ua, up] = useActionState(sansCoupure(undoDuplicateAction), init);
  const uaSubmit = useKeptSubmit(us, ua);
  // Une nouvelle copie a ses propres shifts : le message de l'annulation d'avant ne la cache pas.
  const annulee = us.status === "success" && us.vu === ds.ids?.[0];
  return (
    <div data-copie-semaine>
      <form action={da} onSubmit={daSubmit}>
        <Hidden c={c} />
        <input type="hidden" name="week" value={week} />
        <button
          type="submit"
          name="precedente"
          value="1"
          disabled={dp || up}
          className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-2 disabled:opacity-50"
        >
          {dp ? "Copie…" : "Dupliquer la semaine précédente"}
        </button>
        <details className="px-2.5 pb-1">
          <summary className="cursor-pointer py-1.5 text-xs text-muted hover:text-fg">
            Dupliquer une autre semaine
          </summary>
          <div className="flex flex-col gap-1.5 pb-1">
            <Select name="depuis" aria-label="Semaine à dupliquer" className="text-meta">
              {semainesACopier(week)
                .slice(1)
                .map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
            </Select>
            <Button type="submit" size="sm" variant="secondary" disabled={dp || up}>
              Dupliquer cette semaine
            </Button>
          </div>
        </details>
        {ds.message && !annulee && (
          <div
            role={ds.status === "error" ? "alert" : "status"}
            className={cn("max-w-72 px-2.5 pb-1 text-xs", ds.status === "success" ? "text-success" : "text-danger")}
          >
            {ds.message}
            {!!ds.lignes?.length && (
              <ul className="mt-1 space-y-0.5 text-muted">
                {ds.lignes.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>
      {(!!ds.ids?.length || us.message) && (
        <form action={ua} onSubmit={uaSubmit} className="px-2.5 pb-1">
          <input type="hidden" name="ids" value={ds.ids?.join(",") ?? ""} />
          {!annulee && (
            <button
              type="submit"
              disabled={dp || up}
              className="min-h-11 text-xs font-semibold text-accent hover:underline disabled:opacity-50 lg:min-h-0"
            >
              {up ? "Annulation…" : "Annuler la copie"}
            </button>
          )}
          {us.message && (annulee || us.status === "error") && (
            <p
              role={us.status === "error" ? "alert" : "status"}
              className={cn("max-w-72 text-xs", us.status === "success" ? "text-success" : "text-danger")}
            >
              {us.message}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

/** Publier ou dépublier une seule équipe (bandeau d'équipe du planning). */
export function TeamPublishButton({
  c,
  week,
  team,
  published,
}: {
  c: Ctx;
  week: string;
  team: string;
  published: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(publishWeekAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form
      action={a}
      onSubmit={(e) => (published ? confirmSubmit(e, depublier(`l'équipe ${team}`), aSubmit) : aSubmit(e))}
      className="inline-flex items-center gap-2"
      data-team-publish={team}
    >
      <Hidden c={c} />
      <input type="hidden" name="vuA" value={c.vuA} />
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="team" value={team} />
      <input type="hidden" name="publish" value={published ? "0" : "1"} />
      <button
        type="submit"
        disabled={p}
        className="rounded-md border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
      >
        {published ? `Dépublier ${team}` : `Publier ${team}`}
      </button>
      {s.message && (
        <span
          role="status"
          className={cn("text-xs font-normal", s.status === "success" ? "text-success" : "text-danger")}
        >
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Note du jour (ligne « Notes » du planning) : texte court, vide pour effacer. */
export function DayNoteForm({
  c,
  date,
  text,
  phone = false,
}: {
  c: Ctx;
  date: string;
  text: string;
  /** Vue Jour du téléphone : grand champ et bouton toujours visible. */
  phone?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(saveDayNoteAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="group/note flex items-center gap-1" data-day-note-form={date}>
      <Hidden c={c} />
      <input type="hidden" name="date" value={date} />
      {/* Relue après un refus : le deuxième envoi passe. */}
      <ValeurLue key={s.status === "error" ? s.message : ""} name="noteLue" valeur={text} reponse={s} />
      <input
        name="text"
        defaultValue={text}
        maxLength={500}
        placeholder={phone ? "Ajouter une note pour l'équipe" : "+ note"}
        aria-label={`Note du ${date.split("-").reverse().join("/")}`}
        className={cn(
          "w-full min-w-0 rounded-lg border text-fg hover:border-border focus:border-accent focus:bg-surface focus:outline-none",
          phone
            ? "h-11 border-border bg-surface px-3 text-sm placeholder:text-muted"
            : "h-7 border-transparent bg-transparent px-1.5 text-xs placeholder:text-muted/60",
        )}
      />
      <button
        type="submit"
        disabled={p}
        className={
          phone
            ? "min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-accent"
            : "hidden rounded px-1 text-xs text-muted hover:text-fg group-focus-within/note:block"
        }
        aria-label="OK, enregistrer la note"
      >
        OK
      </button>
      {(s.status === "error" || (phone && s.status === "success")) && (
        <span role="status" className={cn("text-xs", s.status === "error" ? "text-danger" : "text-success")}>
          {s.message}
        </span>
      )}
    </form>
  );
}

export function ValidationForm({
  c,
  shift,
}: {
  c: Ctx;
  shift: {
    id: string;
    employeeId: string | null;
    date: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    actualStart: string | null;
    actualEnd: string | null;
    actualBreakMinutes: number | null;
    meals: number;
    noShow: boolean;
    validated: boolean;
  };
}) {
  const [s, a, p] = useActionState(sansCoupure(validateShiftAction), init);
  const aSubmit = useKeptSubmit(s, a);
  const vu = useVu(s, () => {
    const { employeeId, date, startTime, endTime, breakMinutes } = shift;
    return shiftVu({ employeeId, date, startTime, endTime, breakMinutes });
  });
  const [us, ua, up] = useActionState(sansCoupure(unvalidateShiftAction), init);
  const uaSubmit = useKeptSubmit(us, ua);
  const uvu = useVu(us, () => {
    const { employeeId, date, startTime, endTime, breakMinutes, meals } = shift;
    return shiftVu({ employeeId, date, startTime, endTime, breakMinutes, meals });
  });
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <h3 className="text-body font-semibold text-fg">
        {shift.validated ? "Shift validé" : "Valider les heures réelles"}
      </h3>
      <form action={a} onSubmit={aSubmit} className="space-y-3">
        <Hidden c={c} />
        <input type="hidden" name="id" value={shift.id} />
        <input type="hidden" name="date" value={shift.date} />
        <input type="hidden" name="vu" value={vu} />
        <div className="grid gap-3 sm:grid-cols-4">
          <div>
            <Label htmlFor="va-start">Arrivée</Label>
            <Input id="va-start" name="actualStart" type="time" defaultValue={shift.actualStart ?? shift.startTime} />
          </div>
          <div>
            <Label htmlFor="va-end">Départ</Label>
            <Input id="va-end" name="actualEnd" type="time" defaultValue={shift.actualEnd ?? shift.endTime} />
          </div>
          <div>
            <Label htmlFor="va-break">Pause (min)</Label>
            <Input
              id="va-break"
              name="actualBreakMinutes"
              inputMode="numeric"
              defaultValue={String(shift.actualBreakMinutes ?? shift.breakMinutes)}
            />
          </div>
          <div>
            <Label htmlFor="va-meals">Repas pris</Label>
            <Select id="va-meals" name="meals" defaultValue={String(shift.meals)}>
              {[0, 1, 2].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="noShow" defaultChecked={shift.noShow} /> N&apos;est pas venu(e)
        </label>
        {shift.validated && (
          <div>
            <Label htmlFor="va-reason">Motif de la correction (obligatoire, gardé au journal)</Label>
            <Input id="va-reason" name="reason" required minLength={5} maxLength={500} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={p}>
            {shift.validated ? "Mettre à jour la validation" : "Valider le shift"}
          </Button>
        </div>
        <Msg s={s} />
      </form>
      {shift.validated && (
        <form action={ua} onSubmit={uaSubmit} className="space-y-2">
          <Hidden c={c} />
          <input type="hidden" name="id" value={shift.id} />
          <input type="hidden" name="vu" value={uvu} />
          <div>
            <Label htmlFor="un-reason">Motif de l&apos;annulation (obligatoire, gardé au journal)</Label>
            <Input id="un-reason" name="reason" required minLength={5} maxLength={500} />
          </div>
          <Button type="submit" size="sm" variant="ghost" disabled={up}>
            Annuler la validation
          </Button>
          <Msg s={us} />
        </form>
      )}
    </div>
  );
}

export function ValidateDayButton({ c, date, pending }: { c: Ctx; date: string; pending: number }) {
  const [s, a, p] = useActionState(sansCoupure(validateDayAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-1">
      <Hidden c={c} />
      <input type="hidden" name="date" value={date} />
      <div className="flex items-center gap-1">
        <Select
          name="meals"
          aria-label="Repas des shifts sans repas prévu"
          title="Les repas déjà prévus sur un shift sont gardés. Ce choix complète les shifts sans repas prévu."
          defaultValue="1"
          className="h-7 w-auto px-1 text-xs"
        >
          <option value="0">Repas prévus</option>
          <option value="1">1 repas</option>
          <option value="2">2 repas</option>
        </Select>
        <Button type="submit" size="sm" variant="secondary" disabled={p} className="h-7 px-2 text-xs">
          Valider {pluriel(pending, "shift")}
        </Button>
      </div>
      {s.message && (
        <p
          role={s.status === "error" ? "alert" : "status"}
          className={s.status === "success" ? "text-xs text-success" : "text-xs text-danger"}
        >
          {s.message}
        </p>
      )}
    </form>
  );
}

export function BudgetForm({
  c,
  week,
  salesForecastHt,
  hoursBudget,
}: {
  c: Ctx;
  week: string;
  salesForecastHt: string;
  hoursBudget: string;
}) {
  const [s, a, p] = useActionState(sansCoupure(setBudgetAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2">
      <Hidden c={c} />
      <input type="hidden" name="week" value={week} />
      <ChampsLus reponse={s} valeurs={{ salesForecastHt, hoursBudget }} />
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="bu-sales">CA HT prévu (€)</Label>
          <Input
            id="bu-sales"
            name="salesForecastHt"
            inputMode="decimal"
            defaultValue={salesForecastHt}
            className="h-9 w-36"
          />
        </div>
        <div>
          <Label htmlFor="bu-hours">Heures prévues</Label>
          <Input id="bu-hours" name="hoursBudget" inputMode="decimal" defaultValue={hoursBudget} className="h-9 w-28" />
        </div>
        <Button type="submit" size="sm" variant="secondary" disabled={p} className="h-9">
          Enregistrer le budget
        </Button>
      </div>
      <Msg s={s} />
    </form>
  );
}

/** Palette : « couleur de l'équipe » par défaut, ou une couleur choisie. */
export function ColorPicker({ name, value }: { name: string; value: string | null }) {
  return (
    <fieldset className="col-span-full">
      <legend className="mb-1.5 text-meta font-medium text-fg">Couleur</legend>
      <div className="flex flex-wrap gap-2 text-meta font-medium text-fg">
        <label className="flex h-10 cursor-pointer items-center gap-2 rounded-btn border border-border bg-surface px-3 shadow-xs has-[:checked]:border-accent has-[:checked]:ring-2 has-[:checked]:ring-accent/25 [&>input]:h-4 [&>input]:w-4 [&>input]:shrink-0">
          <input type="radio" name={name} value="" defaultChecked={!value} /> Couleur de l&apos;équipe
        </label>
        {SHIFT_COLORS.map((c) => (
          <label
            key={c.key}
            className={`flex h-10 cursor-pointer items-center gap-2 rounded-btn border px-3 has-[:checked]:ring-2 has-[:checked]:ring-accent/25 [&>input]:h-4 [&>input]:w-4 [&>input]:shrink-0 ${c.cls}`}
          >
            <input type="radio" name={name} value={c.key} defaultChecked={value === c.key} /> {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Ajout en un clic d'un shift prédéfini sur la case choisie. */
function TemplateQuickAdd({
  c,
  templates,
  defaults,
}: {
  c: Ctx;
  templates: { id: string; name: string; startTime: string; endTime: string; team: string | null }[];
  defaults: { employeeId?: string; team?: string; date: string };
}) {
  const annulable = useAnnulable();
  const [s, a, p] = useActionState(sansCoupure(annulable(addFromTemplateAction, "Shift ajouté")), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form
      action={a}
      onSubmit={aSubmit}
      className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
      data-template-quick
    >
      <Hidden c={c} />
      <input type="hidden" name="date" value={defaults.date} />
      {defaults.employeeId ? (
        <input type="hidden" name="employeeId" value={defaults.employeeId} />
      ) : (
        <input type="hidden" name="team" value={defaults.team ?? ""} />
      )}
      <p className="text-meta font-medium text-fg">Horaires types : un clic suffit</p>
      <div className="flex flex-wrap gap-1.5">
        {templates.map((t) => (
          <button
            key={t.id}
            type="submit"
            name="templateId"
            value={t.id}
            disabled={p}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-xs font-medium text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
          >
            {t.name} <span className="num text-muted">{templateHours(t)}</span>
          </button>
        ))}
      </div>
      <Msg s={s} />
    </form>
  );
}

/** Suppression de shifts sur plusieurs salariés et plusieurs jours à la fois (les shifts validés restent). */
export function BulkDeleteForm({
  c,
  employees,
  days,
}: {
  c: Ctx;
  employees: { id: string; name: string; team: string }[];
  days: { date: string; label: string }[];
}) {
  const [s, a, p] = useActionState(sansCoupure(bulkDeleteAction), init);
  const aSubmit = useKeptSubmit(s, a);
  const teams = [...new Set(employees.map((e) => e.team))];
  return (
    <form
      action={a}
      onSubmit={(e) =>
        confirmSubmit(
          e,
          "Supprimer les shifts sélectionnés ? Les shifts déjà validés sont supprimés aussi (trace au journal).",
          aSubmit,
        )
      }
      className="space-y-3"
      data-bulk-delete
    >
      <Hidden c={c} />
      <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1.5 text-meta font-medium text-fg">Salariés</legend>
          {teams.map((t) => (
            <div key={t}>
              <p className="text-xs font-semibold text-muted">{t}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {employees
                  .filter((e) => e.team === t)
                  .map((e) => (
                    <label key={e.id} className="flex items-center gap-1.5">
                      <input type="checkbox" name="employeeIds" value={e.id} /> {e.name}
                    </label>
                  ))}
              </div>
            </div>
          ))}
          <label className="flex items-center gap-1.5">
            <input type="checkbox" name="unassigned" /> Shifts à pourvoir
          </label>
        </fieldset>
        <fieldset className="space-y-1 text-sm">
          <legend className="mb-1.5 text-meta font-medium text-fg">Jours</legend>
          {days.map((d) => (
            <label key={d.date} className="flex items-center gap-1.5">
              <input type="checkbox" name="dates" value={d.date} defaultChecked /> {d.label}
            </label>
          ))}
        </fieldset>
      </div>
      <Button type="submit" size="sm" variant="danger" disabled={p}>
        {p ? "Suppression…" : "Supprimer les shifts sélectionnés"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Création ou modification d'un shift prédéfini. */
export function TemplateForm({
  c,
  teams,
  template,
}: {
  c: Ctx;
  teams: string[];
  template?: {
    id: string;
    name: string;
    team: string | null;
    startTime: string;
    endTime: string;
    resumeStart?: string | null;
    resumeEnd?: string | null;
    breakMinutes: number;
    tag: string | null;
    color: string | null;
    meals?: number;
  };
}) {
  const [s, a, p] = useActionState(sansCoupure(saveTemplateAction), init);
  const aSubmit = useKeptSubmit(s, a);
  const pre = template ? `tp-${template.id.slice(0, 8)}` : "tp-new";
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <Hidden c={c} />
      {template && <input type="hidden" name="id" value={template.id} />}
      {template && <OpenedSince />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor={`${pre}-name`} required>
            Nom
          </Label>
          <Input
            id={`${pre}-name`}
            name="name"
            defaultValue={template?.name ?? ""}
            placeholder="Matin, Soir, Coupure…"
          />
        </div>
        <div>
          <Label htmlFor={`${pre}-team`}>Équipe</Label>
          <Select id={`${pre}-team`} name="team" defaultValue={template?.team ?? ""}>
            <option value="">Toutes</option>
            {teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor={`${pre}-tag`}>Étiquette</Label>
          <Input id={`${pre}-tag`} name="tag" list="sh-tags" defaultValue={template?.tag ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${pre}-start`} required>
            Début
          </Label>
          <Input id={`${pre}-start`} name="startTime" type="time" defaultValue={template?.startTime ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${pre}-end`} required>
            Fin
          </Label>
          <Input id={`${pre}-end`} name="endTime" type="time" defaultValue={template?.endTime ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${pre}-break`}>Pause (minutes)</Label>
          <Input
            id={`${pre}-break`}
            name="breakMinutes"
            inputMode="numeric"
            defaultValue={String(template?.breakMinutes || "")}
            placeholder="0"
          />
        </div>
        <ColorPicker name="color" value={template?.color ?? null} />
      </div>
      {/* v0.273 : coupure, second service du même jour (laisser vide sans coupure). */}
      <fieldset
        className="grid grid-cols-2 gap-3 rounded-xl border border-dashed border-border p-3 sm:grid-cols-3"
        data-template-coupure
      >
        <legend className="px-1 text-xs font-semibold text-muted">Coupure (facultatif)</legend>
        <div>
          <Label htmlFor={`${pre}-rstart`}>Reprise</Label>
          <Input id={`${pre}-rstart`} name="resumeStart" type="time" defaultValue={template?.resumeStart ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${pre}-rend`}>Fin</Label>
          <Input id={`${pre}-rend`} name="resumeEnd" type="time" defaultValue={template?.resumeEnd ?? ""} />
        </div>
        <p className="col-span-2 self-end text-xs text-muted sm:col-span-1 sm:pb-2">
          Posé sur le planning en deux shifts le même jour.
        </p>
      </fieldset>
      {/* v0.318 : repas pris sur place compris (avantage en nature), reporté sur chaque shift posé avec ce modèle. */}
      <label className="flex cursor-pointer items-center gap-2 text-sm" data-template-meal>
        <input
          type="checkbox"
          name="meals"
          // Deux ou trois repas prévus : modifier l'horaire type ne les ramène pas à un (C12-254).
          value={String(template?.meals || 1)}
          defaultChecked={(template?.meals ?? 0) > 0}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        <UtensilsCrossed aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />
        <span className="min-w-0">
          Repas sur place compris{" "}
          <span className="text-xs text-muted">(avantage en nature, repris dans l&apos;export du mois)</span>
        </span>
      </label>
      <datalist id="sh-tags">
        {SHIFT_TAGS.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <Button type="submit" size="sm" disabled={p}>
        {template ? "Enregistrer" : "Ajouter le shift prédéfini"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Étoile d'une absence dans « Absences en favori » (v0.318) : ajoute ou retire l'absence des favoris du planning. */
export function FavoriteAbsenceToggle({ c, kind, label, on }: { c: Ctx; kind: string; label: string; on: boolean }) {
  const [s, a, p] = useActionState(sansCoupure(toggleFavoriteAbsenceAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} data-favorite-toggle={kind}>
      <Hidden c={c} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      <button
        type="submit"
        disabled={p}
        aria-pressed={on}
        title={on ? "Retirer des favoris" : "Mettre en favori"}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-lg border px-2 py-2 text-left text-meta font-medium disabled:opacity-50",
          on ? "border-accent/40 bg-accent-soft text-accent" : "border-border bg-surface text-fg hover:bg-surface-2",
        )}
      >
        <span aria-hidden className="text-body leading-none">
          {on ? "★" : "☆"}
        </span>
        {label}
      </button>
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {s.message}
        </p>
      )}
    </form>
  );
}

export function DeleteTemplateButton({ c, id, name }: { c: Ctx; id: string; name: string }) {
  const [s, a, p] = useActionState(sansCoupure(deleteTemplateAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form
      action={a}
      onSubmit={(e) =>
        confirmSubmit(
          e,
          `Supprimer le shift prédéfini « ${name} » ? Les shifts déjà posés au planning restent. Pour le remettre, il faudra le saisir à nouveau.`,
          aSubmit,
        )
      }
    >
      <Hidden c={c} />
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="ghost" disabled={p}>
        Supprimer
      </Button>
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {s.message}
        </p>
      )}
    </form>
  );
}
