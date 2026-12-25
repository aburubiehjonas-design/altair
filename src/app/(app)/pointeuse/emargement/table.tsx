"use client";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { cn } from "@/components/ui/cn";
import { Img } from "@/components/ui/img";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UtensilsCrossed, X } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL } from "@/lib/team/clock";
import {
  EMARGEMENT_STATUS_LABEL,
  MAX_REAL_BREAK_MINUTES,
  realDuration,
  type EmargementStatus,
} from "@/lib/team/emargement";
import { plannedVu } from "@/lib/team/planning";
import type { EmargementPunch, EmargementRow } from "@/lib/services/team/emargement";
import { approveEventAction, reopenEmargementAction, validateEmargementAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { gesteSansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";

/** `vu` : les horaires prévus affichés quand la ligne a été touchée. */
type Draft = {
  mode: "hours" | "noshow" | "empty";
  start: string;
  end: string;
  pause: string;
  meal: boolean;
  vu?: string;
};
const STATUS_CLASS: Record<EmargementStatus, string> = {
  valide: "bg-success/12 text-success",
  absent_valide: "bg-surface-3 text-muted",
  a_traiter: "bg-warning/12 text-warning",
  pointage_a_valider: "bg-warning/12 text-warning",
  en_cours: "bg-info/12 text-info",
  en_retard: "bg-danger/12 text-danger",
  a_venir: "bg-surface-3 text-muted",
  sans_shift: "bg-danger/12 text-danger",
};
const hm = (t: string) => t.replace(":", "h");
const dur = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const field = "h-9 rounded-lg border border-border bg-field px-2 text-sm text-fg shadow-xs";

function initialDraft(r: EmargementRow): Draft {
  const vu = r.planned ? plannedVu(r.planned) : undefined;
  if (r.real)
    return {
      vu,
      mode: "hours",
      start: r.real.start,
      end: r.real.end,
      pause: String(r.real.breakMinutes),
      meal: r.meals > 0 || r.mealTaken,
    };
  return {
    vu,
    mode: "empty",
    // Départ oublié : l'arrivée pointée est gardée, il ne reste que la fin à saisir.
    start: r.clocked.in?.time ?? r.planned?.start ?? "",
    end: r.planned?.end ?? "",
    pause: String(r.planned?.breakMinutes ?? 0),
    meal: r.meals > 0 || r.mealTaken,
  };
}
const draftMinutes = (d: Draft) =>
  d.mode === "hours" && TIME_RE.test(d.start) && TIME_RE.test(d.end) && d.start !== d.end
    ? realDuration(d.start, d.end, Number(d.pause) || 0)
    : null;

/** Tableau d'émargement : cases à cocher, heures réelles modifiables, « Pas venu ? », validation en lot et détail par ligne. */
export function EmargementTable({
  rows,
  canValidate,
  dayHref,
}: {
  rows: EmargementRow[];
  canValidate: boolean;
  /** Page des pointages de cette journée (corriger, annuler, ajouter). */
  dayHref: string;
}) {
  const router = useRouter();
  // Seules les lignes touchées sont gardées : les autres suivent les pointages qui arrivent pendant que la page est ouverte.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [openKey, setOpen] = useState<string | null>(null);
  const open = rows.find((r) => r.key === openKey) ?? null;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const selectable = useMemo(
    () => rows.filter((r) => canValidate && r.shiftId && r.status === "a_traiter"),
    [rows, canValidate],
  );
  const draftOf = (r: EmargementRow) => drafts[r.key] ?? initialDraft(r);
  const ready = (r: EmargementRow) => {
    const d = draftOf(r);
    return d.mode === "noshow" || draftMinutes(d) !== null;
  };
  const set = (key: string, patch: Partial<Draft>) =>
    setDrafts((all) => {
      const r = rows.find((x) => x.key === key)!;
      return { ...all, [key]: { ...(all[key] ?? initialDraft(r)), ...patch } };
    });
  const toggle = (key: string, on: boolean) =>
    setChecked((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  const allOn = selectable.length > 0 && selectable.every((r) => checked.has(r.key));
  // Une ligne validée entre-temps par quelqu'un d'autre n'a plus de case : elle ne compte plus dans la sélection.
  const chosen = selectable.filter((r) => checked.has(r.key));
  const blocked = chosen.filter((r) => !ready(r));

  const validate = () => {
    const items = chosen.filter(ready).map((r) => {
      const d = draftOf(r);
      return {
        shiftId: r.shiftId!,
        noShow: d.mode === "noshow",
        actualStart: d.mode === "hours" ? d.start : null,
        actualEnd: d.mode === "hours" ? d.end : null,
        actualBreakMinutes: d.mode === "hours" ? Number(d.pause) || 0 : null,
        // Deux repas prévus restent deux : la case dit seulement s'il y en a (AP-105).
        meals: d.mode === "hours" && d.meal ? Math.max(1, r.meals) : 0,
        ...(d.vu && { vu: d.vu }),
      };
    });
    if (!items.length) return;
    start(async () => {
      const r = await gesteSansCoupure(validateEmargementAction(items));
      setMsg({ ok: r.ok, text: r.message });
      // Coupure de réseau : les lignes restent cochées pour recommencer.
      if (estMessageCoupure(r.message)) return;
      // Les lignes refusées restent cochées avec leurs heures : il n'y a plus qu'à corriger et valider.
      const failed = new Set(("failed" in r && r.failed) || (r.ok ? [] : items.map((i) => i.shiftId)));
      setChecked(failed);
      // Le refus a donné les nouveaux horaires : la validation suivante passe en connaissance de cause.
      setDrafts((all) =>
        Object.fromEntries(
          Object.entries(all)
            .filter(([k]) => failed.has(k) || !checked.has(k))
            .map(([k, d]) => [k, failed.has(k) ? { ...d, vu: undefined } : d]),
        ),
      );
      router.refresh();
    });
  };

  const editable = (r: EmargementRow) => canValidate && !!r.shiftId && r.status === "a_traiter";
  const minutesOf = (r: EmargementRow) => (r.status === "valide" ? r.duration : draftMinutes(draftOf(r)));
  // Contenu d'une ligne : le même dans le tableau (ordinateur) et dans les cartes (téléphone, tablette).
  const planned = (r: EmargementRow) =>
    r.planned ? (
      <>
        <p>
          {hm(r.planned.start)} - {hm(r.planned.end)}
        </p>
        <p className="text-xs text-muted">Pause : {r.planned.breakMinutes} min</p>
      </>
    ) : (
      <span className="text-xs font-medium text-danger">Pas de shift prévu</span>
    );
  const clocked = (r: EmargementRow) => (
    <>
      {r.clocked.in ? (
        <p>
          <PunchTime p={r.clocked.in} /> -{" "}
          {r.clocked.out ? <PunchTime p={r.clocked.out} /> : <span className="text-info">en cours</span>}
        </p>
      ) : (
        <p className={r.status === "a_venir" ? "text-muted" : "font-medium text-danger"}>Aucun</p>
      )}
      <p className="text-xs text-muted">
        Pause :{" "}
        {r.clocked.breakMinutes !== null && r.clocked.breakMinutes > 0
          ? `${r.clocked.breakMinutes} min`
          : r.clocked.in
            ? "non pointée"
            : "0 min"}
      </p>
    </>
  );
  const control = (r: EmargementRow) =>
    !r.clocked.in && !r.clocked.out ? (
      <span className="text-xs text-muted" data-no-punch>
        {["a_venir", "en_retard"].includes(r.status) ? "Pas encore pointé" : "Pas de pointage"}
      </span>
    ) : (
      <div className="flex gap-1.5">
        <Thumb p={r.clocked.in} label="arrivée" />
        <Thumb p={r.clocked.out} label="départ" />
      </div>
    );
  const real = (r: EmargementRow) => {
    const d = draftOf(r);
    return r.status === "valide" && r.real ? (
      <>
        <p>
          {hm(r.real.start)} - {hm(r.real.end)}
        </p>
        <p className="text-xs text-muted">
          Pause : {r.real.breakMinutes} min{r.meals ? " · repas" : ""}
        </p>
      </>
    ) : r.status === "absent_valide" ? (
      <p className="text-muted">Absent</p>
    ) : !editable(r) ? (
      <p className="text-muted">—</p>
    ) : d.mode === "noshow" ? (
      <p className="flex items-center gap-2">
        <span className="font-medium text-danger">Pas venu</span>
        <button
          type="button"
          onClick={() => set(r.key, { mode: r.real ? "hours" : "empty" })}
          className="text-xs text-accent hover:underline"
        >
          Annuler
        </button>
      </p>
    ) : d.mode === "empty" ? (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            set(r.key, { mode: "noshow" });
            toggle(r.key, true);
          }}
          className="font-medium text-danger hover:underline"
        >
          Pas venu ?
        </button>
        <button
          type="button"
          onClick={() => set(r.key, { mode: "hours" })}
          className="text-xs text-accent hover:underline"
        >
          Saisir les heures
        </button>
      </div>
    ) : (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1">
          <input
            type="time"
            value={d.start}
            onChange={(e) => set(r.key, { start: e.target.value })}
            aria-label={`Début réel ${r.employee.name}`}
            className={`${field} w-[92px]`}
          />
          <span aria-hidden>-</span>
          <input
            type="time"
            value={d.end}
            onChange={(e) => set(r.key, { end: e.target.value })}
            aria-label={`Fin réelle ${r.employee.name}`}
            className={`${field} w-[92px]`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <label className="flex items-center gap-1">
            Pause{" "}
            <input
              type="number"
              min={0}
              max={MAX_REAL_BREAK_MINUTES}
              value={d.pause}
              onChange={(e) => set(r.key, { pause: e.target.value })}
              aria-label={`Pause réelle ${r.employee.name}`}
              className={`${field} h-7 w-14 px-1.5 text-xs`}
            />{" "}
            min
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={d.meal}
              onChange={(e) => set(r.key, { meal: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            Repas
          </label>
          {r.real && !r.real.breakClocked && (
            <span title="Pause non pointée : la pause prévue est reprise">pause prévue</span>
          )}
          <button
            type="button"
            onClick={() => {
              set(r.key, { mode: "noshow" });
              toggle(r.key, true);
            }}
            className="text-danger hover:underline"
          >
            Pas venu ?
          </button>
        </div>
      </div>
    );
  };
  const tick = (r: EmargementRow) => (
    <input
      type="checkbox"
      aria-label={`Sélectionner ${r.employee.name}`}
      checked={checked.has(r.key)}
      onChange={(e) => toggle(r.key, e.target.checked)}
      className="h-5 w-5 accent-[var(--accent)]"
    />
  );
  const status = (r: EmargementRow) => (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>
      {EMARGEMENT_STATUS_LABEL[r.status]}
    </span>
  );
  const see = (r: EmargementRow) => (
    <button
      type="button"
      onClick={() => setOpen(r.key)}
      aria-label={`Voir les pointages de ${r.employee.name}`}
      className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
    >
      Voir
    </button>
  );

  // Le détail reste hors du bloc mesuré (@container) : dedans, Safari le caserait dans la liste au lieu de l'écran.
  return (
    <>
      <div className="@container flex flex-col gap-3">
        {/* Cartes : la barre suit la liste ; dès qu'un shift est coché, elle reste au bas de l'écran. */}
        {(selectable.length > 0 || msg) && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface-2 px-4 py-3 @max-5xl:order-last",
              (chosen.length > 0 || msg) &&
                "@max-5xl:sticky @max-5xl:bottom-[calc(var(--tabbar-h)+0.5rem)] @max-5xl:z-10 @max-5xl:shadow-card",
            )}
          >
            <p className="text-sm text-muted">
              {chosen.length ? `${pluriel(chosen.length, "shift sélectionné")}` : "0 shift sélectionné"}
              {blocked.length ? ` · ${blocked.length} sans heures réelles` : ""}
            </p>
            {msg && (
              <p role="status" className={`text-sm font-medium ${msg.ok ? "text-success" : "text-warning"}`}>
                {msg.text}
              </p>
            )}
            <button
              type="button"
              onClick={validate}
              disabled={!canValidate || pending || !chosen.length || blocked.length === chosen.length}
              className="ml-auto h-10 rounded-btn bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-40"
            >
              {pending ? "Validation…" : "Valider"}
            </button>
          </div>
        )}

        {/* Téléphone et tablette (v0.894) : une carte par shift. Avant, les heures réelles étaient hors de l'écran. */}
        <div className="@5xl:hidden">
          {selectable.length > 1 && (
            <label className="mb-1 flex min-h-11 w-fit items-center gap-3 px-3.5 text-sm font-medium text-fg">
              <input
                type="checkbox"
                checked={allOn}
                onChange={(e) => setChecked(e.target.checked ? new Set(selectable.map((r) => r.key)) : new Set())}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              Tout sélectionner
            </label>
          )}
          <ul className="grid items-start gap-2 @2xl:grid-cols-2 @2xl:gap-3">
            {rows.map((r) => {
              const minutes = minutesOf(r);
              return (
                <li
                  key={r.key}
                  data-emargement-card
                  className="rounded-2xl border border-border bg-surface p-3.5 text-sm shadow-xs"
                >
                  <div className="flex items-start gap-3">
                    {editable(r) && tick(r)}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg [overflow-wrap:anywhere]">{r.employee.name}</p>
                      <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
                    </div>
                    {status(r)}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <p className="text-xs text-muted">Planifié</p>
                      {planned(r)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted">Émargé</p>
                      {clocked(r)}
                    </div>
                  </div>
                  {(editable(r) || r.status === "valide") && (
                    <div className="mt-3 border-t border-border pt-3">
                      <p className="mb-1 text-xs text-muted">
                        Réel{minutes !== null && minutes !== undefined ? ` · ${dur(minutes)}` : ""}
                      </p>
                      {real(r)}
                    </div>
                  )}
                  <div className="mt-3 flex items-end justify-between gap-2">
                    {r.clocked.in || r.clocked.out ? control(r) : <span />}
                    {see(r)}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="hidden min-w-0 overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs @5xl:block">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="bg-surface-2 text-left text-xs font-semibold text-muted">
              <tr>
                <th className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner"
                    disabled={!selectable.length}
                    checked={allOn}
                    onChange={(e) => setChecked(e.target.checked ? new Set(selectable.map((r) => r.key)) : new Set())}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </th>
                <th className="px-3 py-3">Collaborateur</th>
                <th className="px-3 py-3">Planifié</th>
                <th className="px-3 py-3">Émargé</th>
                <th className="px-3 py-3" title="Photo prise par la borne à l'arrivée et au départ">
                  Contrôle
                </th>
                <th className="px-3 py-3">Réel renseigné</th>
                <th className="px-3 py-3">Durée</th>
                <th className="px-3 py-3">Statut</th>
                <th className="px-3 py-3">
                  <span className="sr-only">Détail</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const minutes = minutesOf(r);
                return (
                  <tr key={r.key} className="align-top">
                    <td className="px-3 py-3">{editable(r) && tick(r)}</td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-fg">{r.employee.name}</p>
                      <p className="text-xs text-muted">{r.employee.team}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">{planned(r)}</td>
                    <td className="whitespace-nowrap px-3 py-3">{clocked(r)}</td>
                    <td className="px-3 py-3">{control(r)}</td>
                    <td className="px-3 py-3">{real(r)}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-medium">
                      {minutes !== null && minutes !== undefined ? dur(minutes) : "-"}
                    </td>
                    <td className="px-3 py-3">{status(r)}</td>
                    <td className="px-3 py-3">{see(r)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {open && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-coal/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="em-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(null);
          }}
        >
          <DialogKeyboard />
          <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-surface p-5 shadow-card">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 id="em-title" className="text-lg font-semibold">
                  {open.employee.name}
                </h2>
                <p className="text-sm text-muted">
                  {open.planned
                    ? `Planifié ${hm(open.planned.start)} - ${hm(open.planned.end)}, pause ${open.planned.breakMinutes} min`
                    : "Pas de shift prévu"}
                  {open.mealTaken ? " · repas pris sur place (déclaré à la borne)" : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(null)}
                aria-label="Fermer"
                className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            {!open.punches.length ? (
              <p className="rounded-xl bg-surface-2 p-4 text-sm text-muted">Aucun pointage ce jour-là.</p>
            ) : (
              <ul className="space-y-3">
                {open.punches.map((p) => (
                  <li
                    key={p.id}
                    className={`flex flex-wrap items-center gap-3 rounded-2xl border border-border p-3 ${p.status === "annule" ? "opacity-60" : ""}`}
                  >
                    <div className="min-w-[150px]">
                      <p className={`font-semibold ${p.status === "annule" ? "line-through" : ""}`}>
                        {CLOCK_KIND_LABEL[p.kind]} à {hm(p.time)}
                      </p>
                      <p className="text-xs text-muted">
                        {CLOCK_SOURCE_LABEL[p.source] ?? p.source}
                        {p.status === "a_valider" ? " · à valider" : p.status === "annule" ? " · annulé" : ""}
                        {p.reason ? ` · ${p.reason}` : ""}
                      </p>
                    </div>
                    {p.status === "a_valider" && (
                      <ActionForm
                        action={approveEventAction}
                        hidden={{ id: p.id }}
                        submit="Accepter"
                        className="order-last ml-auto space-y-0"
                        buttonClass="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                      />
                    )}
                    {p.photo && (
                      <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
                        <Img
                          src={`/pointeuse/photo/${p.id}`}
                          alt={`Photo ${CLOCK_KIND_LABEL[p.kind].toLowerCase()}`}
                          className="h-24 w-24 rounded-xl object-cover"
                        />
                      </a>
                    )}
                    {p.signature && (
                      <Img
                        src={`/pointeuse/signature/${p.id}`}
                        alt={`Signature ${CLOCK_KIND_LABEL[p.kind].toLowerCase()}`}
                        className="h-16 max-w-[200px] rounded-xl border border-border bg-white object-contain p-1"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {open.mealTaken && (
              <p className="mt-3 flex items-center gap-2 text-sm text-muted">
                <UtensilsCrossed className="h-4 w-4" aria-hidden />
                Repas déclaré pris sur place au départ.
              </p>
            )}
            {canValidate && open.shiftId && (open.status === "valide" || open.status === "absent_valide") && (
              <ActionForm
                action={reopenEmargementAction}
                hidden={{ shiftId: open.shiftId }}
                submit="Rouvrir ce shift"
                className="mt-4 space-y-2"
                buttonClass="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <label className="block text-sm font-medium text-fg" htmlFor="reopen-reason">
                  Motif (obligatoire, gardé au journal)
                </label>
                <input
                  id="reopen-reason"
                  name="reason"
                  required
                  minLength={5}
                  maxLength={500}
                  className="h-10 w-full rounded-btn border border-border bg-surface px-3 text-sm text-fg"
                />
              </ActionForm>
            )}
            <p className="mt-4 text-xs text-muted">
              Corriger ou annuler un pointage :{" "}
              <a href={dayHref} className="text-accent hover:underline">
                les pointages de cette journée
              </a>{" "}
              (motif obligatoire, reste visible).
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function PunchTime({ p }: { p: EmargementPunch }) {
  return (
    <span
      className={p.offPlan ? "font-medium text-danger" : "text-fg"}
      title={`${CLOCK_SOURCE_LABEL[p.source] ?? p.source}${p.status === "a_valider" ? ", à valider" : ""}`}
    >
      {hm(p.time)}
      {p.status === "a_valider" ? " (à valider)" : ""}
    </span>
  );
}

function Thumb({ p, label }: { p: EmargementPunch | null; label: string }) {
  // Audit RH R-12 : une vignette parlante (photo, sinon signature, sinon un mot), plus de sablier.
  if (!p)
    return (
      <span
        className="grid h-11 w-11 place-items-center rounded-lg border border-dashed border-border text-center text-xs leading-tight text-muted"
        title={`Pas de pointage de ${label}`}
      >
        {label === "départ" ? "Pas de départ" : "Pas d'arrivée"}
      </span>
    );
  if (!p.photo)
    return p.signature ? (
      <Img
        src={`/pointeuse/signature/${p.id}`}
        alt={`Signature de l'${label} à ${p.time}`}
        loading="lazy"
        className="h-11 w-11 rounded-lg border border-border bg-white object-contain p-0.5"
      />
    ) : (
      <span
        className="grid h-11 w-11 place-items-center rounded-lg border border-dashed border-border text-xs text-muted"
        title={`Pas de photo à l'${label}`}
      >
        Sans photo
      </span>
    );
  return (
    <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
      <Img
        src={`/pointeuse/photo/${p.id}`}
        alt={`Photo de l'${label} à ${p.time}`}
        loading="lazy"
        className="h-11 w-11 rounded-lg object-cover"
      />
    </a>
  );
}
