"use client";
import { useState } from "react";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import type { EmargementRow } from "@/lib/services/team/emargement";
import { Coche, Controle, Emarge, Planifie, Reel, Statut, Voir } from "./emargement-cellules";
import { dur } from "./emargement-commun";
import { DetailShift } from "./emargement-detail";
import { useEmargement, type Emargement } from "./emargement-etat";

type Liste = { rows: EmargementRow[]; e: Emargement; onOpen: (key: string) => void };

/** Cartes : la barre suit la liste ; dès qu'un shift est coché, elle reste au bas de l'écran. */
function BarreValidation({ e, canValidate }: { e: Emargement; canValidate: boolean }) {
  const { msg, pending, chosen, blocked, byHand, validate } = e;
  return (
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
        {byHand ? ` · ${byHand} à cocher à part (pause ou heures à vérifier)` : ""}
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
  );
}

/** Téléphone et tablette (v0.894) : une carte par shift. Avant, les heures réelles étaient hors de l'écran. */
function Cartes({ rows, e, onOpen }: Liste) {
  const { selectable, allOn, noBulk, toggleAll, editable, minutesOf } = e;
  return (
    <div className="@5xl:hidden">
      {selectable.length > 1 && (
        <label className="mb-1 flex min-h-11 w-fit items-center gap-3 px-3.5 text-sm font-medium text-fg">
          <input
            type="checkbox"
            checked={allOn}
            disabled={noBulk}
            onChange={(ev) => toggleAll(ev.target.checked)}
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
                {editable(r) && <Coche r={r} e={e} />}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-fg [overflow-wrap:anywhere]">{r.employee.name}</p>
                  <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
                </div>
                <Statut r={r} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-muted">Planifié</p>
                  <Planifie r={r} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted">Émargé</p>
                  <Emarge r={r} />
                </div>
              </div>
              {(editable(r) || r.status === "valide") && (
                <div className="mt-3 border-t border-border pt-3">
                  <p className="mb-1 text-xs text-muted">
                    Réel{minutes !== null && minutes !== undefined ? ` · ${dur(minutes)}` : ""}
                  </p>
                  <Reel r={r} e={e} />
                </div>
              )}
              <div className="mt-3 flex items-end justify-between gap-2">
                {r.clocked.in || r.clocked.out ? <Controle r={r} /> : <span />}
                <Voir r={r} onOpen={onOpen} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Tableau({ rows, e, onOpen }: Liste) {
  const { allOn, noBulk, toggleAll, editable, minutesOf } = e;
  return (
    <div className="hidden min-w-0 overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs @5xl:block">
      <table className="w-full min-w-[1000px] text-sm">
        <thead className="bg-surface-2 text-left text-xs font-semibold text-muted">
          <tr>
            <th className="w-10 px-3 py-3">
              <input
                type="checkbox"
                aria-label="Tout sélectionner"
                checked={allOn}
                disabled={noBulk}
                onChange={(ev) => toggleAll(ev.target.checked)}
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
                <td className="px-3 py-3">{editable(r) && <Coche r={r} e={e} />}</td>
                <td className="px-3 py-3">
                  <p className="font-medium text-fg">{r.employee.name}</p>
                  <p className="text-xs text-muted">{r.employee.team}</p>
                </td>
                <td className="whitespace-nowrap px-3 py-3">
                  <Planifie r={r} />
                </td>
                <td className="whitespace-nowrap px-3 py-3">
                  <Emarge r={r} />
                </td>
                <td className="px-3 py-3">
                  <Controle r={r} />
                </td>
                <td className="px-3 py-3">
                  <Reel r={r} e={e} />
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-medium">
                  {minutes !== null && minutes !== undefined ? dur(minutes) : "—"}
                </td>
                <td className="px-3 py-3">
                  <Statut r={r} />
                </td>
                <td className="px-3 py-3">
                  <Voir r={r} onOpen={onOpen} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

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
  const e = useEmargement(rows, canValidate);
  const [openKey, setOpen] = useState<string | null>(null);
  const open = rows.find((r) => r.key === openKey) ?? null;

  // Le détail reste hors du bloc mesuré (@container) : dedans, Safari le caserait dans la liste au lieu de l'écran.
  return (
    <>
      <div className="@container flex flex-col gap-3">
        {(e.selectable.length > 0 || e.msg) && <BarreValidation e={e} canValidate={canValidate} />}
        <Cartes rows={rows} e={e} onOpen={setOpen} />
        <Tableau rows={rows} e={e} onOpen={setOpen} />
      </div>
      {open && <DetailShift open={open} canValidate={canValidate} dayHref={dayHref} onClose={() => setOpen(null)} />}
    </>
  );
}
